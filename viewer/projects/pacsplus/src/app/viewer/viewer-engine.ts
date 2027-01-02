import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import {
  Enums as CsEnums, RenderingEngine, cache, eventTarget, getRenderingEngine, imageLoader, metaData, utilities as csUtils, type Types,
} from '@cornerstonejs/core';
import * as csTools from '@cornerstonejs/tools';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { PrefsService } from '../core/prefs.service';
import { LutPreset, WlPreset } from '../core/prefs.model';
import { initCornerstone } from './cs-init';
import { destroyRenderingEngine } from './graphics';
import { SlicePrefetcher, estimateImageBytes } from './slice-prefetch';
import { ViewExam, ViewImage, ViewSeries } from './exam.model';
import {
  LayoutSpec, SINGLE, assignSlots, clampLayout, scrollFirst, slotCount, tilesPerSlot,
} from './layout';
import { OrientationLabels, canPositionSync, edgeLabels, nearestIndex, signedDistance, sliceNormal } from './sync';
import {
  PixelFrame, Profile, cardiothoracicRatio, dist3, profileAlong, roiStats, solveAxisScales, spacingScale, windowFromRoi, isPlausibleSpacing, calibrationAlong } from './measure-tools';
import { isTemporary } from './mpr/mpr-tools';
import { blankTestFor } from './roi-tools';
import { ANNOTATION_TOOLS, CS_TOOL_CLASSES, TOOL_BY_ID, VIEW_TOOLS, drawsAnnotation, toolLabel } from './tools';
import { I18nService } from '../core/i18n/i18n.service';
import type { TranslationKey } from '../core/i18n/en';
import { MaskLayer, MaskSource, MaskStyle, PlaneViewport } from './ai/mask-layer';
import { SegMask } from './ai/seg-parse';

const RE_ID = 'pp-engine';
const TG_ID = 'pp-tools';
const { ToolGroupManager, Enums: ToolEnums, annotation } = csTools;
const Events = CsEnums.Events;
const ANNOTATION_CHANGE_EVENTS = [
  csTools.Enums.Events.ANNOTATION_COMPLETED, csTools.Enums.Events.ANNOTATION_MODIFIED, csTools.Enums.Events.ANNOTATION_REMOVED,
];

type ToolMode = NonNullable<ReturnType<typeof TOOL_BY_ID.get>>['mode'];
interface CompletedAnnotation {
  annotationUID?: string;
  metadata?: { toolName?: string; referencedImageId?: string };
  data?: { handles?: { points?: unknown[] } };
}

/** Status-bar hints shown when a tool that needs several steps is selected. */
const HINTS: Record<string, TranslationKey> = {
  'calibrate-line': 'tool.hintCalibrateLine',
  'calibrate-disc': 'tool.hintCalibrateDisc',
  'calibrate-xy': 'tool.hintCalibrateXY',
  'roi-wl-rect': 'tool.hintRoiRect',
  'roi-wl-circle': 'tool.hintRoiCircle',
  profile: 'tool.hintProfile',
  'ct-ratio': 'tool.hintCtRatio',
};

export interface Slot {
  series: ViewSeries | null;
  /** Index of the image shown by the slot's first tile. */
  first: number;
}

export interface Tile {
  id: string;
  slot: number;
  index: number;
}

export interface TileInfo {
  imageNo: number;
  imageCount: number;
  seriesNo: number;
  seriesDesc: string;
  wc: number | null;
  ww: number | null;
  zoomPct: number | null;
  mmPer100px: number | null;
  location: string;
  thickness: string;
  instance: string;
  labels: OrientationLabels;
  key: boolean;
  empty: boolean;
  invert: boolean;
  colormap: boolean;
  exam: ViewExam | null;
}

export type WlScope = 'single' | 'series' | 'all';
export type SyncMode = 'none' | 'number' | 'position';

const NO_MASK: MaskStyle = { visible: false, opacity: 0, fill: false, outline: false, hidden: new Set(), colors: new Map() };

const EMPTY_LABELS: OrientationLabels = { top: '', bottom: '', left: '', right: '' };
const sub3 = (a: Types.Point3, b: Types.Point3): Types.Point3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Percentile window of an image's pixel data, used by "W/L (auto)". */
function autoWindow(image: { getPixelData(): ArrayLike<number>; slope?: number; intercept?: number; preScale?: { scaled?: boolean }; minPixelValue: number; maxPixelValue: number }): [number, number] {
  const px = image.getPixelData();
  // The loader usually hands over pixels already rescaled (HU on CT) while still reporting the file's slope and
  // intercept; applying them a second time moves a CT window down by 1024 HU and the image comes out white.
  const scaled = !!image.preScale?.scaled;
  const slope = scaled ? 1 : image.slope ?? 1;
  const intercept = scaled ? 0 : image.intercept ?? 0;
  const step = Math.max(1, Math.floor(px.length / 60000));
  const samples: number[] = [];
  for (let i = 0; i < px.length; i += step) samples.push(px[i] * slope + intercept);
  samples.sort((a, b) => a - b);
  const lo = samples[Math.floor(samples.length * 0.01)] ?? image.minPixelValue;
  const hi = samples[Math.floor(samples.length * 0.995)] ?? image.maxPixelValue;
  return hi > lo ? [lo, hi] : [image.minPixelValue, Math.max(image.maxPixelValue, image.minPixelValue + 1)];
}

/**
 * Owns everything Cornerstone-related for one viewer window: the rendering engine, one stack
 * viewport per tile, the shared tool group, layout/slot state, synchronisation and the command set
 * behind every menu item, toolbox button and macro step.
 */
@Injectable()
export class ViewerEngine {
  private readonly prefsSvc = inject(PrefsService);
  private readonly auth = inject(PpAuthService);
  private readonly i18n = inject(I18nService);

  /** Fills the image cache with the rest of every series on screen; at low priority and without retrying, so it never competes with the reader. */
  private readonly prefetcher = new SlicePrefetcher({
    load: (imageId) => imageLoader.loadAndCacheImage(imageId, { priority: 10, requestType: CsEnums.RequestType.Prefetch, retry: false } as never),
    isCached: (imageId) => cache.getImageLoadObject(imageId) !== undefined,
  });
  /** The series each slot is being prefetched for, so scrolling inside a series does not restart it. */
  private readonly prefetching = new Map<string, string>();
  private readonly stopPrefetchWhenOff = effect(() => {
    if (!this.prefsSvc.prefs().prefetch) { this.prefetcher.cancelAll(); this.prefetching.clear(); }
  });

  readonly ready = signal(false);
  readonly exams = signal<ViewExam[]>([]);
  readonly examIndex = signal(0);
  readonly layout = signal<LayoutSpec>(SINGLE);
  readonly slots = signal<Slot[]>([]);
  readonly tiles = computed<Tile[]>(() => {
    const l = this.layout();
    const per = tilesPerSlot(l);
    return Array.from({ length: slotCount(l) * per }, (_, n) => ({ id: `v${Math.floor(n / per)}_${n % per}`, slot: Math.floor(n / per), index: n % per }));
  });
  readonly activeTile = signal('v0_0');
  readonly info = signal<Record<string, TileInfo>>({});
  readonly tool = signal('wl');
  readonly wlScope = signal<WlScope>('single');
  readonly syncMode = signal<SyncMode>('none');
  /** The saved "ROI / Annotation" setting. */
  readonly annotationsVisible = computed(() => this.prefsSvc.prefs().overlay?.annotations !== false);
  readonly scout = signal(false);
  readonly realSize = signal(false);
  readonly playing = signal(false);
  readonly recording = signal(false);
  readonly keyImageVersion = signal(0);
  /** Bumped whenever the drawn annotations change, so "unsaved changes" can be re-evaluated. */
  readonly annotationRevision = signal(0);
  readonly message = signal('');

  private re: RenderingEngine | null = null;
  private toolGroup: ReturnType<typeof ToolGroupManager.createToolGroup> | null = null;
  private els = new Map<string, HTMLElement>();
  private readonly listeners = new Map<string, () => void>();
  /** The tile a pointer is held down on. Only a window dragged by hand is copied to other viewports. */
  private heldTile: string | null = null;
  private cine: ReturnType<typeof setInterval> | null = null;
  private recorded: { cmd: string; arg?: string | number | boolean }[] = [];
  private mountedIds = '';
  private mounting: Promise<void> = Promise.resolve();
  private maximizedFrom: { layout: LayoutSpec; slots: Slot[]; tile: string } | null = null;
  private readonly hidden = new Map<string, Set<string>>();
  private readonly maskLayers = new Map<string, MaskLayer>();
  private resizeObs: ResizeObserver | null = null;
  private rafInfo = 0;
  private readonly dirtyInfo = new Set<string>();

  /** Supplies the AI mask and its style for the series shown in a tile (set by the AI findings service). */
  maskProvider: (series: ViewSeries | null) => { mask: SegMask | null; style: MaskStyle } = () => ({ mask: null, style: NO_MASK });

  /** Repaints the AI mask of every tile (after its data or style changed). */
  redrawMasks(): void {
    for (const layer of this.maskLayers.values()) layer.redraw();
  }

  /** Hook set by the component: handlers that need dialogs (prompts) or windows. */
  ui: {
    prompt: (text: string, title: string, value?: string) => Promise<string | null>;
    alert: (text: string, title?: string) => Promise<void>;
    profile: (p: Profile & { length: number; unit: 'mm' | 'px' }) => void;
  } = { prompt: () => Promise.resolve(null), alert: () => Promise.resolve(), profile: () => undefined };

  readonly activeSlot = computed(() => Number(this.activeTile().slice(1).split('_')[0]));
  readonly activeExam = computed(() => this.exams()[this.examIndex()] ?? null);

  // ── Setup ─────────────────────────────────────────────────────────────────
  async init(container: HTMLElement): Promise<void> {
    await initCornerstone(() => this.auth.getAccessToken());
    for (const cls of CS_TOOL_CLASSES) {
      try { csTools.addTool(cls as never); } catch { /* already registered */ }
    }
    this.re = new RenderingEngine(RE_ID);
    this.toolGroup = ToolGroupManager.getToolGroup(TG_ID) ?? ToolGroupManager.createToolGroup(TG_ID) ?? null;
    if (this.toolGroup) {
      for (const cls of CS_TOOL_CLASSES) {
        if (!this.toolGroup.hasTool(cls.toolName)) this.toolGroup.addTool(cls.toolName);
      }
      const arrowCfg = { getTextCallback: (done: (t: string) => void) => { void this.askArrowText().then(done); }, changeTextCallback: (_d: unknown, _e: unknown, done: (t: string) => void) => { void this.askArrowText().then(done); } };
      this.toolGroup.setToolConfiguration(csTools.ArrowAnnotateTool.toolName, arrowCfg);
    }
    eventTarget.addEventListener(csTools.Enums.Events.ANNOTATION_COMPLETED, this.onCompleted);
    for (const ev of ANNOTATION_CHANGE_EVENTS) eventTarget.addEventListener(ev, this.onAnnotationChanged);
    this.resizeObs = new ResizeObserver(() => this.re?.resize(true, false));
    this.resizeObs.observe(container);
    this.ready.set(true);
    this.applyToolModes();
  }

  destroy(): void {
    this.prefetcher.cancelAll();
    this.prefetching.clear();
    this.stopCine();
    eventTarget.removeEventListener(csTools.Enums.Events.ANNOTATION_COMPLETED, this.onCompleted);
    for (const ev of ANNOTATION_CHANGE_EVENTS) eventTarget.removeEventListener(ev, this.onAnnotationChanged);
    annotation.state.removeAllAnnotations(); // a global store: it would outlast this window, and the sign-in
    this.resizeObs?.disconnect();
    for (const off of this.listeners.values()) off();
    this.listeners.clear();
    destroyRenderingEngine(this.re);
    this.re = null;
    ToolGroupManager.destroyToolGroup(TG_ID);
    this.toolGroup = null;
    this.ready.set(false);
  }

  private pendingArrowText: string | null = null;
  private async askArrowText(): Promise<string> {
    if (this.pendingArrowText !== null) { const t = this.pendingArrowText; this.pendingArrowText = null; return t; }
    // "Arrow Line" is an arrow without a caption; the tool discards annotations with empty text, so use a blank.
    if (this.tool() === 'arrow-line') return ' ';
    return (await this.ui.prompt(this.i18n.t('en.annotationText'), toolLabel(this.i18n.t, 'annotation'))) ?? '';
  }

  // ── Exams & slots ─────────────────────────────────────────────────────────
  setExams(exams: ViewExam[], examIndex = 0): void {
    this.exams.set(exams);
    this.examIndex.set(Math.min(examIndex, Math.max(0, exams.length - 1)));
    this.hidden.clear();
  }

  /** Series of the active exam that have images (hidden ones are filtered at display time). */
  seriesOfActiveExam(): ViewSeries[] {
    return this.activeExam()?.series ?? [];
  }

  /** The hanging layout from the user's presets for the exam's modality (first row). */
  hangingFor(exam: ViewExam): LayoutSpec {
    const preset = this.prefsSvc.prefs().hanging.find((h) => h.modality === exam.modality) ?? this.prefsSvc.prefs().hanging.find((h) => h.modality === '*');
    const row = preset?.rows[0];
    return row ? clampLayout(row) : SINGLE;
  }

  setLayout(layout: LayoutSpec, startSeries = 0, keepSlotSeries = false): void {
    const l = clampLayout(layout);
    const list = this.activeExam()?.series ?? [];
    const old = this.slots();
    const idx = assignSlots(list.length, slotCount(l), startSeries);
    const slots: Slot[] = idx.map((i, n) => {
      if (keepSlotSeries && old[n]?.series) return { series: old[n].series, first: old[n].first };
      return { series: i === null ? null : list[i], first: 0 };
    });
    this.setCustom(l, slots);
  }

  /** Applies an explicit layout and slot content (compare, all series, key images …). */
  setCustom(layout: LayoutSpec, slots: Slot[]): void {
    const l = clampLayout(layout);
    this.maximizedFrom = null;
    this.layout.set(l);
    this.slots.set(slots.slice(0, slotCount(l)));
    while (this.slots().length < slotCount(l)) this.slots.update((a) => [...a, { series: null, first: 0 }]);
    if (!this.tiles().some((t) => t.id === this.activeTile())) this.activeTile.set('v0_0');
    // Same tile elements as before: nothing will re-mount, so reload the stacks directly.
    if (this.re && this.tiles().map((t) => t.id).join(',') === this.mountedIds) {
      void Promise.all(this.slots().map((_, i) => this.refreshSlot(i, true)));
    }
  }

  /** Puts the given series (any exam) into a slot. */
  assignSeries(slot: number, series: ViewSeries | null): void {
    this.slots.update((s) => s.map((x, i) => (i === slot ? { series, first: 0 } : x)));
    void this.refreshSlot(slot, true);
  }

  visibleImages(series: ViewSeries): ViewImage[] {
    const hide = this.hidden.get(series.key);
    return hide?.size ? series.images.filter((i) => !hide.has(i.imageId)) : series.images;
  }

  // ── Mounting viewports ────────────────────────────────────────────────────
  /** Resolves when the viewports requested so far are mounted. */
  whenMounted(): Promise<void> {
    return this.mounting.catch(() => undefined);
  }

  /** Called by the component after the tile elements have been (re)rendered. */
  mount(elements: Map<string, HTMLElement>): Promise<void> {
    this.mounting = this.mounting.then(() => this.doMount(elements), () => this.doMount(elements));
    return this.mounting;
  }

  private async doMount(elements: Map<string, HTMLElement>): Promise<void> {
    if (!this.re || !this.toolGroup) return;
    const re = this.re;
    for (const off of this.listeners.values()) off();
    this.listeners.clear();
    for (const vp of re.getViewports()) {
      try { this.toolGroup.removeViewports(RE_ID, vp.id); } catch { /* not in group */ }
      re.disableElement(vp.id);
    }
    this.els = elements;
    this.mountedIds = [...elements.keys()].join(',');
    if (!elements.size) return;
    re.setViewports([...elements].map(([id, element]) => ({
      viewportId: id, type: CsEnums.ViewportType.STACK, element: element as HTMLDivElement,
      defaultOptions: { background: [0, 0, 0] as Types.Point3 },
    })));
    for (const id of elements.keys()) {
      this.toolGroup.addViewport(id, RE_ID);
      this.bindElement(id, elements.get(id) as HTMLElement);
    }
    this.applyToolModes();
    await Promise.all(this.slots().map((_, i) => this.refreshSlot(i, true)));
    this.refreshScout();
  }

  private viewport(tileId: string): Types.IStackViewport | null {
    return (this.re?.getViewport(tileId) as Types.IStackViewport | undefined) ?? null;
  }

  private tilesOfSlot(slot: number): Tile[] {
    return this.tiles().filter((t) => t.slot === slot);
  }

  private bindElement(id: string, el: HTMLElement): void {
    const layer = new MaskLayer(el, (): MaskSource => {
      const slot = this.slots()[Number(id.slice(1).split('_')[0])];
      return { viewport: (this.viewport(id) as unknown as PlaneViewport | null), ...this.maskProvider(slot?.series ?? null) };
    });
    this.maskLayers.set(id, layer);
    const mark = () => { this.markInfo(id); layer.redraw(); };
    const names = [Events.IMAGE_RENDERED, Events.CAMERA_MODIFIED, Events.STACK_NEW_IMAGE];
    const onVoi = (ev: Event) => { mark(); this.propagateVoi(id, ev as CustomEvent); };
    names.forEach((n) => el.addEventListener(n, mark));
    el.addEventListener(Events.VOI_MODIFIED, onVoi);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.deltaY === 0) return; // sideways wheel / Shift+wheel: not a scroll of the stack
      const dir = (e.deltaY > 0 ? 1 : -1) * (this.prefsSvc.prefs().wheelForward ? 1 : -1);
      this.activeTile.set(id);
      if (e.ctrlKey) this.zoomBy(id, dir > 0 ? 0.9 : 1.1);
      else this.scrollSlot(Number(id.slice(1).split('_')[0]), dir);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const onDown = () => { this.activeTile.set(id); this.heldTile = id; };
    const onUp = () => { if (this.heldTile === id) this.heldTile = null; };
    el.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    this.listeners.set(id, () => {
      layer.dispose();
      this.maskLayers.delete(id);
      names.forEach((n) => el.removeEventListener(n, mark));
      el.removeEventListener(Events.VOI_MODIFIED, onVoi);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    });
  }

  /** (Re)loads the stack of every tile of a slot and positions it at the slot's first image. */
  async refreshSlot(slot: number, reloadStack: boolean): Promise<void> {
    const s = this.slots()[slot];
    if (!s) return;
    const tiles = this.tilesOfSlot(slot);
    const images = s.series ? this.visibleImages(s.series) : [];
    const ids = images.map((i) => i.imageId);
    await Promise.all(tiles.map(async (t) => {
      const vp = this.viewport(t.id);
      if (!vp) return;
      const idx = s.first + t.index;
      if (!ids.length || idx >= ids.length) {
        this.setInfo(t.id, { ...this.blankInfo(s), empty: true });
        if (!ids.length) { try { await vp.setStack([], 0); } catch { /* nothing to show */ } }
        vp.getCanvas().style.visibility = 'hidden';
        return;
      }
      vp.getCanvas().style.visibility = 'visible';
      try {
        if (reloadStack || vp.getImageIds().length !== ids.length) await vp.setStack(ids, idx);
        else if (vp.getCurrentImageIdIndex() !== idx) await vp.setImageIdIndex(idx);
        this.applyDisplayDefaults(vp);
        vp.render();
      } catch {
        this.message.set(this.i18n.t('en.imageFail'));
      }
      this.markInfo(t.id);
    }));
    this.prefetchSlot(slot, s.series, ids, reloadStack);
  }

  /** Queues the series shown in a slot for background loading, starting at the slice being read. */
  private prefetchSlot(slot: number, series: ViewSeries | null, ids: string[], force: boolean): void {
    const key = `slot${slot}`;
    // Only server images: a folder or CD is read from disk on demand, and queueing it would only fill the cache.
    if (!series || !ids.length || !ids[0].startsWith('wadors:') || !this.prefsSvc.prefs().prefetch) {
      this.prefetcher.cancel(key);
      this.prefetching.delete(key);
      return;
    }
    if (!force && this.prefetching.get(key) === series.key) return;
    this.prefetching.set(key, series.key);
    this.prefetcher.schedule(key, ids, this.slots()[slot]?.first ?? 0, estimateImageBytes(series.images[0]?.meta));
  }

  private blankInfo(s: Slot): TileInfo {
    return {
      imageNo: 0, imageCount: s.series?.images.length ?? 0, seriesNo: s.series?.number ?? 0, seriesDesc: s.series?.description ?? '',
      wc: null, ww: null, zoomPct: null, mmPer100px: null, location: '', thickness: '', instance: '', labels: EMPTY_LABELS,
      key: false, empty: true, invert: false, colormap: false, exam: this.examOf(s.series),
    };
  }

  private examOf(series: ViewSeries | null): ViewExam | null {
    return series ? this.exams().find((e) => e.key === series.examKey) ?? null : null;
  }

  private applyDisplayDefaults(vp: Types.IStackViewport): void {
    if (this.realSize() && this.prefsSvc.prefs().realSizePitchMm) this.applyRealSize(vp);
  }

  // ── Scrolling & synchronisation ───────────────────────────────────────────
  scrollSlot(slot: number, delta: number, fromSync = false): void {
    const s = this.slots()[slot];
    if (!s?.series) return;
    const n = this.visibleImages(s.series).length;
    const first = scrollFirst(s.first, delta, n);
    if (first === s.first && !fromSync) return;
    this.slots.update((all) => all.map((x, i) => (i === slot ? { ...x, first } : x)));
    void this.refreshSlot(slot, false);
    if (fromSync || this.syncMode() === 'none') return;
    this.syncFrom(slot, delta);
  }

  private syncFrom(slot: number, delta: number): void {
    const all = this.slots();
    const src = all[slot];
    if (!src?.series) return;
    const srcImages = this.visibleImages(src.series);
    const srcImg = srcImages[src.first];
    const srcNormal = src.series.orientation ? sliceNormal(src.series.orientation) : null;
    all.forEach((dst, i) => {
      if (i === slot || !dst.series) return;
      const n = this.visibleImages(dst.series).length;
      let next = dst.first;
      if (this.syncMode() === 'position') {
        const dstNormal = dst.series.orientation ? sliceNormal(dst.series.orientation) : null;
        if (!srcImg?.position || !srcNormal || !canPositionSync(src.series?.frameOfReferenceUid ?? '', srcNormal, dst.series.frameOfReferenceUid, dstNormal)) return;
        const dists = this.visibleImages(dst.series).map((im) => (im.position && dstNormal ? signedDistance(im.position, dstNormal) : Number.NaN));
        if (dists.some(Number.isNaN)) return;
        next = nearestIndex(dists, signedDistance(srcImg.position, srcNormal));
      } else {
        next = scrollFirst(dst.first, delta, n);
      }
      this.slots.update((a) => a.map((x, k) => (k === i ? { ...x, first: next } : x)));
      void this.refreshSlot(i, false);
    });
  }

  goTo(slot: number, index: number): void {
    const s = this.slots()[slot];
    if (!s?.series) return;
    this.scrollSlot(slot, index - s.first);
  }

  // ── Tool state ────────────────────────────────────────────────────────────
  private bindingsFor(csName: string, primary: string | null): { mouseButton: number }[] {
    const B = ToolEnums.MouseBindings;
    const out: { mouseButton: number }[] = [];
    if (primary === csName) out.push({ mouseButton: B.Primary });
    if (csName === csTools.PanTool.toolName) out.push({ mouseButton: B.Auxiliary });
    if (csName === csTools.ZoomTool.toolName) out.push({ mouseButton: B.Secondary });
    return out;
  }

  /** Re-applies the active tool, passive annotation tools, middle/right-button navigation and scout lines. */
  applyToolModes(): void {
    const tg = this.toolGroup;
    if (!tg) return;
    const def = TOOL_BY_ID.get(this.tool());
    const primary = def?.cs ?? null;
    for (const name of [...VIEW_TOOLS, ...ANNOTATION_TOOLS]) {
      const bindings = this.bindingsFor(name, primary);
      // setToolActive only ever adds bindings, so a tool that lost the left button must be reset first, otherwise
      // Zoom/Pan/Magnify keep reacting to the left button after another tool was chosen.
      const stale = (tg.getToolOptions(name)?.bindings ?? []).some((b) => !bindings.some((n) => n.mouseButton === b.mouseButton));
      if (stale) tg.setToolDisabled(name);
      if (bindings.length) tg.setToolActive(name, { bindings });
      else if (ANNOTATION_TOOLS.includes(name)) {
        if (this.annotationsVisible()) tg.setToolPassive(name); else tg.setToolDisabled(name);
      } else tg.setToolDisabled(name);
    }
    this.refreshScout();
  }

  private refreshScout(): void {
    const tg = this.toolGroup;
    if (!tg) return;
    if (this.scout()) tg.setToolEnabled(csTools.ReferenceLinesTool.toolName);
    else tg.setToolDisabled(csTools.ReferenceLinesTool.toolName);
    if (this.scout()) {
      tg.setToolConfiguration(csTools.ReferenceLinesTool.toolName, { sourceViewportId: this.activeTile() });
    }
    this.re?.render();
  }

  selectTool(id: string): void {
    const def = TOOL_BY_ID.get(id);
    if (!def || def.kind !== 'mouse') return;
    this.cancelDrawing();
    this.tool.set(id);
    if (id === 'wl') this.wlScope.set('single');
    if (id === 'wl-series') this.wlScope.set('series');
    if (id === 'wl-all') this.wlScope.set('all');
    this.ctHeartWidth = null;
    this.xyFirst = null;
    const hint = HINTS[def.mode ?? ''];
    this.message.set(hint ? this.i18n.t(hint) : '');
    this.applyToolModes();
  }

  // ── Per-viewport operations ───────────────────────────────────────────────
  private targets(scope: 'tile' | 'slot' | 'all' = 'tile'): string[] {
    const active = this.activeTile();
    if (scope === 'all') return this.tiles().map((t) => t.id);
    if (scope === 'slot') return this.tilesOfSlot(this.activeSlot()).map((t) => t.id);
    return [active];
  }

  private forTargets(scope: 'tile' | 'slot' | 'all', fn: (vp: Types.IStackViewport, id: string) => void): void {
    for (const id of this.targets(scope)) {
      const vp = this.viewport(id);
      if (vp) { fn(vp, id); vp.render(); }
    }
  }

  /** Shares a dragged window. Commands (presets, auto, reset, hanging rules) set their own viewports themselves. */
  private propagateVoi(sourceId: string, ev: CustomEvent): void {
    if (this.heldTile !== sourceId) return;
    const scope = this.wlScope();
    if (scope === 'single') return;
    const range = (ev.detail as { range?: { lower: number; upper: number } } | undefined)?.range;
    if (!range) return;
    const slotOfSource = Number(sourceId.slice(1).split('_')[0]);
    for (const t of this.tiles()) {
      if (t.id === sourceId) continue;
      if (scope === 'series' && t.slot !== slotOfSource) continue;
      const vp = this.viewport(t.id);
      if (vp) { vp.setProperties({ voiRange: { lower: range.lower, upper: range.upper } }); vp.render(); }
    }
  }

  setWindow(center: number, width: number, scope: 'tile' | 'slot' | 'all' = 'tile'): void {
    const w = Math.max(1, width);
    this.forTargets(scope, (vp) => vp.setProperties({ voiRange: { lower: center - w / 2, upper: center + w / 2 } }));
  }

  /** The viewports a window change reaches under the chosen W/L tool: the active one, its series, or all. */
  private wlTargets(): 'tile' | 'slot' | 'all' {
    const scope = this.wlScope();
    return scope === 'single' ? 'tile' : scope === 'series' ? 'slot' : 'all';
  }

  applyWlPreset(p: WlPreset): void {
    this.setWindow(p.center, p.width, this.wlTargets());
  }

  /** One window per series, from the image being read: one series' window is meaningless on another. */
  autoWl(): void {
    const ranges = new Map<number, [number, number]>();
    // The active tile goes first, so its image decides for its series.
    for (const id of new Set([this.activeTile(), ...this.targets(this.wlTargets())])) {
      const vp = this.viewport(id);
      const imageId = vp?.getCurrentImageId();
      if (!vp || !imageId) continue;
      const slot = Number(id.slice(1).split('_')[0]);
      let range = ranges.get(slot);
      if (!range) {
        const image = cache.getImage(imageId);
        if (image) ranges.set(slot, range = autoWindow(image as never));
      }
      if (range) vp.setProperties({ voiRange: { lower: range[0], upper: range[1] } });
      else vp.resetProperties();
      vp.render();
    }
  }

  resetWl(): void {
    this.resetTargets((vp) => { const p = vp.getProperties(); vp.resetProperties(); vp.setProperties({ invert: p.invert, colormap: p.colormap }); });
  }

  /** Resets the viewports the W/L tool reaches that hold an image, each to its own image's window. */
  private resetTargets(reset: (vp: Types.IStackViewport) => void): void {
    this.forTargets(this.wlTargets(), (vp) => { if (vp.getCurrentImageId()) reset(vp); });
  }

  applyLut(p: LutPreset): void {
    // 'hot' was the name of an earlier default that is not a registered colormap: map it to '2hot'.
    const name = p.colormap === 'gray' ? 'Grayscale' : p.colormap === 'hot' ? '2hot' : p.colormap;
    this.forTargets('slot', (vp) => {
      try {
        vp.setProperties({ colormap: { name } as never, invert: p.invert });
      } catch {
        this.message.set(this.i18n.t('en.lutMissing', { name: p.name }));
      }
    });
  }

  toggleInvert(): void {
    this.forTargets('tile', (vp) => vp.setProperties({ invert: !vp.getProperties().invert }));
  }

  setSharpen(amount: number): void {
    this.forTargets('slot', (vp) => vp.setProperties({ sharpening: amount }));
  }

  flip(axis: 'h' | 'v'): void {
    this.forTargets('tile', (vp) => {
      const cam = vp.getCamera();
      vp.setCamera(axis === 'h' ? { flipHorizontal: !cam.flipHorizontal } : { flipVertical: !cam.flipVertical });
    });
  }

  rotateBy(deg: number): void {
    this.forTargets('tile', (vp) => {
      const next = (((vp.getRotation() + deg) % 360) + 360) % 360;
      vp.setViewPresentation({ rotation: next });
    });
  }

  zoomBy(id: string, factor: number): void {
    const vp = this.viewport(id);
    if (!vp) return;
    const cam = vp.getCamera();
    if (cam.parallelScale) { vp.setCamera({ parallelScale: cam.parallelScale / factor }); vp.render(); }
  }

  resetView(): void {
    this.resetTargets((vp) => { vp.resetCamera(); vp.resetProperties(); });
    this.realSize.set(false);
  }

  /** One image pixel per screen pixel ("Display Original"). */
  displayOriginal(): void {
    this.forTargets('tile', (vp) => {
      const el = vp.element;
      const dpr = 1;
      const cam = vp.getCamera();
      vp.resetCamera();
      const base = vp.getCamera();
      const sp = this.pixelSpacingOf(vp);
      const mmPerImagePixel = sp ?? 1;
      const worldHeight = (el.clientHeight * dpr) * mmPerImagePixel;
      vp.setCamera({ ...base, parallelScale: worldHeight / 2, focalPoint: cam.focalPoint });
    });
  }

  private pixelSpacingOf(vp: Types.IStackViewport): number | null {
    const id = vp.getCurrentImageId();
    if (!id) return null;
    const plane = metaData.get('imagePlaneModule', id) as { rowPixelSpacing?: number; columnPixelSpacing?: number } | undefined;
    return plane?.rowPixelSpacing ?? null;
  }

  private applyRealSize(vp: Types.IStackViewport): void {
    const pitch = this.prefsSvc.prefs().realSizePitchMm;
    if (!pitch) return;
    const cam = vp.getCamera();
    const imageId = vp.getCurrentImageId();
    if (!this.hasSpacing(imageId)) return; // nothing to be life-size against: left as it is
    const a = vp.canvasToWorld([0, 0]);
    const c = vp.canvasToWorld([0, 100]);
    const scale = this.realScale(imageId, [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
    // A calibrated image is larger in reality than its file units say, so fewer of them fit the same glass.
    vp.setCamera({ parallelScale: (vp.element.clientHeight * pitch) / (2 * scale), focalPoint: cam.focalPoint });
  }

  setRealSize(on: boolean): boolean {
    if (on && !this.prefsSvc.prefs().realSizePitchMm) return false;
    this.realSize.set(on);
    this.forTargets('all', (vp) => { if (on) this.applyRealSize(vp); else vp.resetCamera(); });
    return true;
  }

  // ── Annotation helpers ────────────────────────────────────────────────────
  /**
   * Abandons a half-drawn annotation (an angle waiting for its third point, a line mid-drag). Cornerstone tools keep that
   * state until the next click, so leaving it alone makes the tool refuse new annotations after a tool switch or a clear.
   */
  private cancelDrawing(): void {
    this.cancelling = true;
    try {
      for (const t of this.tiles()) {
        const el = this.viewport(t.id)?.element;
        if (!el) continue;
        const uid = csTools.cancelActiveManipulations(el);
        if (uid) annotation.state.removeAnnotation(uid);
      }
    } finally {
      this.cancelling = false;
    }
  }

  deleteSelectedAnnotations(): number {
    this.cancelDrawing();
    // Cornerstone keeps a removed annotation in its selection: count only those that still exist, then clear it.
    const sel = annotation.selection.getAnnotationsSelected().filter((uid) => annotation.state.getAnnotation(uid));
    sel.forEach((uid) => annotation.state.removeAnnotation(uid));
    annotation.selection.deselectAnnotation();
    this.re?.render();
    return sel.length;
  }

  clearAnnotations(): void {
    this.cancelDrawing();
    annotation.state.removeAllAnnotations();
    this.re?.render();
  }

  /** Every annotation currently drawn on an image of `exam` (any tool; the document writer filters what it can store). */
  annotationsOf(exam: ViewExam): ReturnType<typeof annotation.state.getAllAnnotations> {
    const ids = new Set(exam.series.flatMap((s) => s.images.map((i) => i.imageId)));
    return annotation.state.getAllAnnotations().filter((a) => !isTemporary(a) && ids.has(String(a.metadata?.referencedImageId)));
  }

  /** Adds annotations read back from the server (already validated) and redraws. */
  restoreAnnotations(list: ReturnType<typeof annotation.state.getAllAnnotations>): void {
    for (const a of list) annotation.state.addAnnotation(a, undefined as never);
    this.annotationRevision.update((v) => v + 1);
    this.re?.render();
  }

  selectAllAnnotations(on: boolean): void {
    const all = annotation.state.getAllAnnotations();
    if (!on) { annotation.selection.deselectAnnotation(); return; }
    all.forEach((a) => a.annotationUID && annotation.selection.setAnnotationSelected(a.annotationUID, true, true));
    this.re?.render();
  }

  /** Shows or hides measurements whenever the setting changes, from this window or another one. */
  private readonly followAnnotationSetting = effect(() => {
    const on = this.annotationsVisible();
    untracked(() => {
      // A tool that draws keeps its own measurements on screen, so it cannot stay selected while they are hidden.
      if (!on && drawsAnnotation(this.tool())) this.selectTool('arrow');
      else this.applyToolModes();
      this.re?.render();
    });
  });

  // ── Key images (held in memory; ReadingSession loads them from and saves them to the server) ──
  private readonly keyImages = new Map<string, Set<string>>();

  private keyStore(exam: ViewExam): Set<string> {
    let set = this.keyImages.get(exam.key);
    if (!set) this.keyImages.set(exam.key, (set = new Set()));
    return set;
  }

  /** SOP Instance UIDs marked as key images in `exam`, sorted so two equal sets compare equal. */
  keyImageUids(exam: ViewExam): string[] {
    return [...this.keyStore(exam)].sort();
  }

  /** Replaces the exam's key images (used when they are read back from the server). */
  setKeyImages(exam: ViewExam, uids: Iterable<string>): void {
    this.keyImages.set(exam.key, new Set(uids));
    this.keyImageVersion.update((v) => v + 1);
  }

  isKeyImage(exam: ViewExam | null, sopUid: string): boolean {
    this.keyImageVersion();
    return !!exam && this.keyStore(exam).has(sopUid);
  }

  toggleKeyImage(): void {
    const t = this.activeTile();
    const ti = this.tiles().find((x) => x.id === t);
    const s = ti ? this.slots()[ti.slot] : null;
    if (!ti || !s?.series) return;
    const img = this.visibleImages(s.series)[s.first + ti.index];
    const exam = this.examOf(s.series);
    if (!img || !exam) return;
    const set = this.keyStore(exam);
    if (set.has(img.sopUid)) set.delete(img.sopUid); else set.add(img.sopUid);
    this.keyImageVersion.update((v) => v + 1);
    this.markInfo(t);
  }

  /** A virtual series holding the exam's key images, in series order. */
  keyImageSeries(exam: ViewExam): ViewSeries | null {
    const keys = this.keyStore(exam);
    const images = exam.series.flatMap((s) => s.images.filter((i) => keys.has(i.sopUid)));
    if (!images.length) return null;
    return { ...exam.series[0], key: `${exam.key}/keyimages`, seriesUid: 'keyimages', number: 0, description: 'Key Images', images };
  }

  // ── Hide / undo (viewer-only; nothing is deleted on the server) ───────────
  hideCurrentImage(): void {
    const ti = this.tiles().find((x) => x.id === this.activeTile());
    const s = ti ? this.slots()[ti.slot] : null;
    if (!ti || !s?.series) return;
    const imgs = this.visibleImages(s.series);
    const img = imgs[s.first + ti.index];
    if (!img || imgs.length <= 1) return;
    const set = this.hidden.get(s.series.key) ?? new Set<string>();
    set.add(img.imageId);
    this.hidden.set(s.series.key, set);
    this.hiddenStack.push({ series: s.series.key, imageId: img.imageId });
    this.slots.update((all) => all.map((x, i) => (i === ti.slot ? { ...x, first: Math.min(x.first, imgs.length - 2) } : x)));
    void this.refreshSlot(ti.slot, true);
  }

  private readonly hiddenStack: { series: string; imageId: string }[] = [];
  undoHidden(): void {
    const last = this.hiddenStack.pop();
    if (!last) return;
    this.hidden.get(last.series)?.delete(last.imageId);
    this.slots().forEach((_, i) => void this.refreshSlot(i, true));
  }

  // ── Re-order / cine / maximise ────────────────────────────────────────────
  rearrange(mode: 'instance' | 'position' | 'reverse'): void {
    const slot = this.activeSlot();
    const s = this.slots()[slot];
    if (!s?.series) return;
    const normal = s.series.orientation ? sliceNormal(s.series.orientation) : null;
    const imgs = s.series.images;
    if (mode === 'reverse') imgs.reverse();
    else if (mode === 'instance') imgs.sort((a, b) => a.instanceNumber - b.instanceNumber);
    else if (normal && imgs.every((i) => i.position)) imgs.sort((a, b) => signedDistance(a.position as number[], normal) - signedDistance(b.position as number[], normal));
    void this.refreshSlot(slot, true);
  }

  startCine(fps = 8): void {
    this.stopCine();
    this.playing.set(true);
    this.cine = setInterval(() => {
      const slot = this.activeSlot();
      const s = this.slots()[slot];
      if (!s?.series) return;
      const n = this.visibleImages(s.series).length;
      if (n < 2) return;
      this.scrollSlot(slot, s.first >= n - 1 ? -(n - 1) : 1, true);
    }, Math.max(40, 1000 / fps));
  }

  stopCine(): void {
    if (this.cine) clearInterval(this.cine);
    this.cine = null;
    this.playing.set(false);
  }

  toggleMaximize(tileId: string): void {
    if (this.maximizedFrom) {
      const m = this.maximizedFrom;
      this.maximizedFrom = null;
      this.layout.set(m.layout);
      this.slots.set(m.slots);
      this.activeTile.set(m.tile);
      return;
    }
    const slot = Number(tileId.slice(1).split('_')[0]);
    const s = this.slots()[slot];
    if (!s?.series || (slotCount(this.layout()) === 1 && tilesPerSlot(this.layout()) === 1)) return;
    const saved = { layout: this.layout(), slots: this.slots(), tile: tileId };
    this.layout.set(SINGLE);
    this.slots.set([{ ...s }]);
    this.maximizedFrom = saved;
    this.activeTile.set('v0_0');
  }

  // ── Export ────────────────────────────────────────────────────────────────
  activeCanvas(): HTMLCanvasElement | null {
    return this.viewport(this.activeTile())?.getCanvas() ?? null;
  }

  async activePng(): Promise<Blob | null> {
    const c = this.activeCanvas();
    if (!c) return null;
    return new Promise((resolve) => c.toBlob((b) => resolve(b), 'image/png'));
  }

  // ── Calibration ───────────────────────────────────────────────────────────
  /** Whether the real size of a pixel is known: from the file, or set by the user. Without it 1 pixel is drawn as 1 unit. */
  private hasSpacing(imageId: string | undefined): boolean {
    if (!imageId) return false;
    const plane = metaData.get('imagePlaneModule', imageId) as { pixelSpacing?: number[] | null } | undefined;
    return !!plane?.pixelSpacing || !!metaData.get('calibratedPixelSpacing', imageId);
  }

  /** Real millimetres per drawn unit along `d` on this image: 1 unless the user calibrated its pixels. */
  private realScale(imageId: string | undefined, d: Types.Point3): number {
    const cal = imageId ? metaData.get('calibratedPixelSpacing', imageId) as { rowPixelSpacing?: number; columnPixelSpacing?: number } | undefined : undefined;
    if (!imageId || !cal?.rowPixelSpacing || !cal.columnPixelSpacing) return 1;
    const plane = metaData.get('imagePlaneModule', imageId) as
      { rowPixelSpacing?: number; columnPixelSpacing?: number; rowCosines?: Types.Point3; columnCosines?: Types.Point3 } | undefined;
    const row = plane?.rowPixelSpacing || 1;
    const col = plane?.columnPixelSpacing || row;
    return calibrationAlong(d, plane?.rowCosines ?? [1, 0, 0], plane?.columnCosines ?? [0, 1, 0], cal.columnPixelSpacing / col, cal.rowPixelSpacing / row);
  }

  /** Whether the image in the active tile has a known real size. */
  sizeKnown(): boolean {
    return this.hasSpacing(this.viewport(this.activeTile())?.getCurrentImageId());
  }

  /** Current pixel spacing (mm) of the image shown in a viewport. */
  private spacingOf(vp: Types.IStackViewport, imageId?: string): { row: number; col: number } {
    const id = imageId ?? vp.getCurrentImageId();
    const plane = (id ? metaData.get('imagePlaneModule', id) : undefined) as { rowPixelSpacing?: number; columnPixelSpacing?: number } | undefined;
    const row = plane?.rowPixelSpacing ?? 1;
    return { row, col: plane?.columnPixelSpacing ?? row };
  }

  /** Replaces the pixel spacing of the active series with a calibrated one (row = y step, col = x step). */
  calibrate(rowSpacing: number, colSpacing = rowSpacing): void {
    const ti = this.tiles().find((x) => x.id === this.activeTile());
    const s = ti ? this.slots()[ti.slot] : null;
    if (!s?.series || !(rowSpacing > 0) || !(colSpacing > 0)) return;
    for (const img of s.series.images) {
      csUtils.calibratedPixelSpacingMetadataProvider.add(img.imageId, {
        rowPixelSpacing: rowSpacing, columnPixelSpacing: colSpacing, type: CsEnums.CalibrationTypes.USER,
      } as never);
    }
    const vp = this.viewport(this.activeTile());
    vp?.calibrateSpacing(vp.getCurrentImageId());
    if (this.realSize()) this.forTargets('all', (v) => this.applyRealSize(v));
    this.re?.render();
    this.markInfo(this.activeTile());
  }

  // ── Tools that act on a finished drawing (calibration, ROI → W/L, profile, CT ratio) ──────
  private ctHeartWidth: number | null = null;
  private cancelling = false;
  private xyFirst: { seg: [Types.Point3, Types.Point3]; real: number } | null = null;

  private readonly onAnnotationChanged = (): void => { this.annotationRevision.update((v) => v + 1); };

  private readonly onCompleted = (ev: Event): void => {
    if (this.cancelling) return;
    const a = (ev as CustomEvent<{ annotation?: CompletedAnnotation }>).detail?.annotation;
    const def = TOOL_BY_ID.get(this.tool());
    if (!a || isTemporary(a) || !def?.mode || def.mode === 'wl' || a.metadata?.toolName !== def.cs) return;
    this.runMode(def.mode, a).catch(() => { this.message.set(this.i18n.t('en.measureFail')); });
  };

  private frameOf(imageId: string | undefined): PixelFrame | null {
    const img = imageId ? cache.getImage(imageId) : undefined;
    if (!img || img.color) return null;
    return { data: img.getPixelData() as ArrayLike<number>, cols: img.columns, rows: img.rows };
  }

  private toPixel(vp: Types.IStackViewport, p: Types.Point3): [number, number] {
    const data = vp.getImageData();
    const idx = data?.imageData.worldToIndex?.(p) as number[] | undefined;
    if (!idx || !Number.isFinite(idx[0]) || !Number.isFinite(idx[1])) throw new Error('no image data');
    return [idx[0], idx[1]];
  }

  /** Title of the pixel-calibration prompts. */
  private calTitle(): string {
    return this.i18n.t('m.pixelCal');
  }

  private async askNumber(text: string, title: string, min: number, max: number): Promise<number | null> {
    const raw = await this.ui.prompt(text, title, '');
    if (raw === null) return null;
    const v = Number(raw.trim().replace(',', '.'));
    if (!Number.isFinite(v) || v < min || v > max) {
      await this.ui.alert(this.i18n.t('en.numberBetween', { min, max }), title);
      return null;
    }
    return v;
  }

  private async runMode(mode: NonNullable<ToolMode>, a: CompletedAnnotation): Promise<void> {
    const vp = this.viewport(this.activeTile());
    if (!vp) return;
    const pts = (a.data?.handles?.points ?? []) as Types.Point3[];
    const imageId = a.metadata?.referencedImageId ?? vp.getCurrentImageId();
    const drop = () => {
      if (a.annotationUID) annotation.state.removeAnnotation(a.annotationUID);
      vp.render();
    };

    switch (mode) {
      case 'calibrate-line':
      case 'calibrate-disc': {
        if (pts.length < 2) return;
        const line = mode === 'calibrate-line';
        const measured = line ? dist3(pts[0], pts[1]) : 2 * dist3(pts[0], pts[1]);
        drop();
        const real = await this.askNumber(this.i18n.t(line ? 'en.calLineReal' : 'en.calDiscReal'), this.calTitle(), 0.1, 2000);
        const k = real === null ? null : spacingScale(measured, real);
        if (!k) return;
        const sp = this.spacingOf(vp, imageId);
        if (!isPlausibleSpacing(sp.row * k) || !isPlausibleSpacing(sp.col * k)) { await this.ui.alert(this.i18n.t('en.calImplausibleLine'), this.calTitle()); return; }
        this.calibrate(sp.row * k, sp.col * k);
        this.message.set(this.i18n.t('en.calibrated', { mm: (sp.col * k).toFixed(3) }));
        return;
      }
      case 'calibrate-xy': {
        if (pts.length < 2) return;
        const seg: [Types.Point3, Types.Point3] = [pts[0], pts[1]];
        drop();
        const first = this.xyFirst;
        const real = await this.askNumber(this.i18n.t(first ? 'en.calSecondReal' : 'en.calFirstReal'), this.i18n.t('en.calTitleXY'), 0.1, 2000);
        if (real === null) { this.xyFirst = null; return; }
        if (!first) {
          this.xyFirst = { seg, real };
          this.message.set(this.i18n.t('en.calSecondLine'));
          return;
        }
        this.xyFirst = null;
        const plane = metaData.get('imagePlaneModule', imageId) as { rowCosines?: Types.Point3; columnCosines?: Types.Point3 } | undefined;
        const k = solveAxisScales([first.seg[0], first.seg[1], seg[0], seg[1]], first.real, real, plane?.rowCosines ?? [1, 0, 0], plane?.columnCosines ?? [0, 1, 0]);
        if (!k) { await this.ui.alert(this.i18n.t('en.calUnusable'), this.calTitle()); return; }
        const sp = this.spacingOf(vp, imageId);
        if (!isPlausibleSpacing(sp.row * k.ky) || !isPlausibleSpacing(sp.col * k.kx)) { await this.ui.alert(this.i18n.t('en.calImplausibleXY'), this.calTitle()); return; }
        this.calibrate(sp.row * k.ky, sp.col * k.kx);
        this.message.set(this.i18n.t('en.calibratedXY', { x: (sp.col * k.kx).toFixed(3), y: (sp.row * k.ky).toFixed(3) }));
        return;
      }
      case 'roi-wl-rect':
      case 'roi-wl-circle': {
        const frame = this.frameOf(imageId);
        drop();
        if (!frame || pts.length < 2) { this.message.set(this.i18n.t('en.roiNeedsGray')); return; }
        const stats = roiStats(frame, mode === 'roi-wl-rect' ? 'rect' : 'circle', pts.map((p) => this.toPixel(vp, p)), blankTestFor(imageId));
        if (!stats) return;
        const w = windowFromRoi(stats);
        this.setWindow(w.center, w.width, this.wlTargets());
        return;
      }
      case 'profile': {
        const frame = this.frameOf(imageId);
        if (!frame || pts.length < 2) { this.message.set(this.i18n.t('en.profileNeedsGray')); return; }
        const prof = profileAlong(frame, this.toPixel(vp, pts[0]), this.toPixel(vp, pts[1]));
        if (!prof) return;
        this.ui.profile({ ...prof, length: dist3(pts[0], pts[1]) * this.realScale(imageId, sub3(pts[1], pts[0])), unit: this.hasSpacing(imageId) ? 'mm' : 'px' });
        return;
      }
      case 'ct-ratio': {
        if (pts.length < 2) return;
        const len = dist3(pts[0], pts[1]) * this.realScale(imageId, sub3(pts[1], pts[0]));
        if (this.ctHeartWidth === null) {
          this.ctHeartWidth = len;
          this.message.set(this.i18n.t('en.ctHeartMarked'));
          return;
        }
        const heart = this.ctHeartWidth;
        this.ctHeartWidth = null;
        const r = cardiothoracicRatio(heart, len);
        this.message.set('');
        if (r !== null) await this.ui.alert(this.i18n.t('en.ctResult', { unit: this.hasSpacing(imageId) ? 'mm' : 'px', heart: heart.toFixed(1), thorax: len.toFixed(1), ratio: r.toFixed(2), percent: (r * 100).toFixed(0) }), toolLabel(this.i18n.t, 'ct-ratio'));
        return;
      }
    }
  }

  // ── Overlay information ───────────────────────────────────────────────────
  private markInfo(id: string): void {
    this.dirtyInfo.add(id);
    if (this.rafInfo) return;
    this.rafInfo = requestAnimationFrame(() => {
      this.rafInfo = 0;
      const ids = [...this.dirtyInfo];
      this.dirtyInfo.clear();
      this.info.update((cur) => {
        const next = { ...cur };
        for (const tid of ids) { const v = this.computeInfo(tid); if (v) next[tid] = v; }
        return next;
      });
    });
  }

  private setInfo(id: string, v: TileInfo): void {
    this.info.update((c) => ({ ...c, [id]: v }));
  }

  private computeInfo(tileId: string): TileInfo | null {
    const t = this.tiles().find((x) => x.id === tileId);
    const s = t ? this.slots()[t.slot] : null;
    const vp = this.viewport(tileId);
    if (!t || !s || !vp) return null;
    const images = s.series ? this.visibleImages(s.series) : [];
    const idx = s.first + t.index;
    if (!s.series || idx >= images.length) return { ...this.blankInfo(s) };
    const img = images[idx];
    const props = vp.getProperties();
    const voi = props.voiRange;
    let mm100: number | null = null;
    let drawn100: number | null = null;
    let labels = EMPTY_LABELS;
    try {
      // canvasToWorld takes CSS pixels (not device pixels), so no devicePixelRatio factor here
      const a = vp.canvasToWorld([0, 0]);
      const b = vp.canvasToWorld([100, 0]);
      const c = vp.canvasToWorld([0, 100]);
      const down: Types.Point3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      drawn100 = Math.hypot(...down);
      // The ruler stands upright, and only where the real size of a pixel is known.
      const imageId = vp.getCurrentImageId();
      if (this.hasSpacing(imageId)) mm100 = drawn100 * this.realScale(imageId, down);
      if (s.series.orientation) labels = edgeLabels([b[0] - a[0], b[1] - a[1], b[2] - a[2]], down);
    } catch { /* viewport not ready */ }
    const ps = this.pixelSpacingOf(vp);
    const zoomPct = drawn100 && ps ? Math.round((ps / (drawn100 / 100)) * 100) : null; // calibration does not zoom
    const loc = img.sliceLocation ?? (img.position && s.series.orientation ? signedDistance(img.position, sliceNormal(s.series.orientation) ?? [0, 0, 1]) : null);
    return {
      imageNo: idx + 1, imageCount: images.length, seriesNo: s.series.number, seriesDesc: s.series.description,
      wc: voi ? (voi.upper + voi.lower) / 2 : null, ww: voi ? voi.upper - voi.lower : null,
      zoomPct, mmPer100px: mm100,
      location: loc === null ? '' : `${loc.toFixed(1)} mm`,
      thickness: img.sliceThickness ? `${img.sliceThickness.toFixed(1)} mm` : '',
      instance: img.instanceNumber ? String(Math.floor(img.instanceNumber / 1000) || img.instanceNumber) : '',
      labels,
      key: this.isKeyImage(this.examOf(s.series), img.sopUid), empty: false, invert: !!props.invert, colormap: !!props.colormap,
      exam: this.examOf(s.series),
    };
  }

  // ── Macro recording ───────────────────────────────────────────────────────
  startRecording(): void { this.recorded = []; this.recording.set(true); }
  stopRecording(): { cmd: string; arg?: string | number | boolean }[] { this.recording.set(false); return this.recorded.splice(0); }
  record(cmd: string, arg?: string | number | boolean): void {
    if (this.recording()) this.recorded.push(arg === undefined ? { cmd } : { cmd, arg });
  }

  get renderingEngine(): RenderingEngine | null { return this.re ?? getRenderingEngine(RE_ID) ?? null; }
}
