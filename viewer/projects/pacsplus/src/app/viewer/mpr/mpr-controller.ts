import {
  CONSTANTS, Enums, RenderingEngine, addVolumesToViewports, cache, eventTarget, getRenderingEngine, metaData, setVolumesForViewports, volumeLoader,
} from '@cornerstonejs/core';
import * as csTools from '@cornerstonejs/tools';
import { ToolGroupManager } from '@cornerstonejs/tools';
import { I18nError } from '../../core/i18n/i18n.service';
import { ViewSeries } from '../exam.model';
import { VoxelGrid, clampIntoGrid } from './volume-bounds';
import { DEFAULT_VR_QUALITY, VrQuality, sampleMultiplier } from './vr-quality';
import { VR_PRESETS, brightEnd, defaultPresetFor, scalePreset } from './vr-presets';
import { vrView } from './vr-views';
import { Range, colormapName, clampOpacity, overlayOpacityMapping, suggestOverlayRange, valueRange, windowToRange } from './fusion';

export type MprPlane = 'axial' | 'coronal' | 'sagittal';
export type MprBlend = 'avg' | 'mip' | 'minip';

export const MPR_PLANES: readonly MprPlane[] = ['axial', 'coronal', 'sagittal'];
/** Reference-line colours: the viewer's red / green / yellow accents (see styles.scss). */
export const PLANE_COLORS: Record<MprPlane, string> = { axial: '#e8584f', coronal: '#4cae4c', sagittal: '#e8d44d' };
export { VR_PRESETS } from './vr-presets';

const RE_ID = 'pp-mpr-engine';
const TG_MPR = 'pp-mpr-tools';
const TG_3D = 'pp-mpr-3d-tools';
const BACKGROUND: [number, number, number] = [0, 0, 0];
/** How far in from each face the crop box starts: nearly nothing is cut until a handle is dragged. */
const CROP_START = 0.001;
const SLAB_STEPS_MM = [1, 3, 5, 10, 20, 40];

export interface MprElements {
  axial: HTMLElement;
  coronal: HTMLElement;
  sagittal: HTMLElement;
  volume: HTMLElement;
}

export const PLANE_IDS: Record<MprPlane, string> = { axial: 'mpr-axial', coronal: 'mpr-coronal', sagittal: 'mpr-sagittal' };
const VOLUME_VIEWPORT_ID = 'mpr-3d';

interface CrosshairsLike {
  toolCenter?: number[];
  setToolCenter?(centre: [number, number, number], suppressEvents?: boolean): void;
  setSlabThickness?(viewport: unknown, mm: number): void;
  resetCrosshairs?(): void;
}

/** The overlay (PET) of a fusion once its voxels are in: the suggested window and the span of its values. */
export interface OverlayReady {
  /** Window the overlay was first shown with. */
  range: Range;
  /** Lowest and highest voxel value, the bounds of the window sliders. */
  data: Range;
}

export interface OverlayStyle {
  /** Id from `FUSION_COLORMAPS`. */
  colormap: string;
  /** 0…1. */
  opacity: number;
}

type SlabViewport = {
  setSlabThickness(mm: number): void;
  setBlendMode(mode: unknown): void;
  setProperties(p: Record<string, unknown>, volumeId?: string): void;
  setCamera?(c: Record<string, unknown>): void;
  getCamera?(): { viewPlaneNormal?: number[]; viewUp?: number[] };
  resetCamera(o?: Record<string, unknown>): void;
  render(): void;
  getProperties(): { voiRange?: { lower: number; upper: number } };
  canvasToWorld(p: [number, number]): number[];
};

/**
 * All voxel values of a loaded volume. Streaming volumes keep one array per slice, so `getScalarData()` can throw
 * ("No scalar data available"); the complete-array accessor assembles them. `null` when neither is available.
 */
function readVoxels(volume: unknown): ArrayLike<number> | null {
  const vm = (volume as { voxelManager?: { getScalarData?(): ArrayLike<number>; getCompleteScalarDataArray?(): ArrayLike<number> } }).voxelManager;
  for (const read of [() => vm?.getScalarData?.(), () => vm?.getCompleteScalarDataArray?.()]) {
    try {
      const data = read();
      if (data?.length) return data;
    } catch { /* try the next accessor */ }
  }
  return null;
}

function readVoi(imageId: string): { lower: number; upper: number } | null {
  const lut = metaData.get('voiLutModule', imageId) as { windowCenter?: number | number[]; windowWidth?: number | number[] } | undefined;
  const c = Array.isArray(lut?.windowCenter) ? lut?.windowCenter[0] : lut?.windowCenter;
  const w = Array.isArray(lut?.windowWidth) ? lut?.windowWidth[0] : lut?.windowWidth;
  if (typeof c !== 'number' || typeof w !== 'number' || !Number.isFinite(c) || !(w > 0)) return null;
  return { lower: c - w / 2, upper: c + w / 2 };
}

/**
 * Multi-planar reconstruction of one image series: axial / coronal / sagittal views of the same volume with linked
 * crosshairs, thick-slab MIP/MinIP/average, and a volume-rendered 3D view. It owns a separate Cornerstone rendering
 * engine so the reading stacks underneath are left untouched, and frees the volume when disposed.
 */
export class MprController {
  private readonly volumeId = `cornerstoneStreamingImageVolume:pp-mpr-${Date.now().toString(36)}`;
  private volume: { load(cb?: unknown): void; destroy?(): void; framesLoaded?: number } | null = null;
  private progressTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  private voi: { lower: number; upper: number } | null = null;
  private viewportIds: string[] = [];
  private quality: VrQuality = DEFAULT_VR_QUALITY;
  private presetId = '';
  /** The bright end of the loaded series (see applyPreset); `null` until it is measured. */
  private bright: number | null = null;
  private loadToken = 0;
  private cropOn = false;
  /** Where the 3D model was looking when it opened; `resetCamera` alone keeps the current orientation. */
  private volumeHome: { viewPlaneNormal: number[]; viewUp: number[] } | null = null;

  // Fusion overlay (PET over CT): a second volume added to the three planes.
  private readonly overlayId = `cornerstoneStreamingImageVolume:pp-mpr-fusion-${Date.now().toString(36)}`;
  private overlayVolume: { cancelLoading?(): void } | null = null;
  private overlayStyle: OverlayStyle = { colormap: 'hot', opacity: 0.5 };
  private overlayRange: Range = { lower: 0, upper: 1 };
  private overlayInitial: Range | null = null;
  private overlayToken = 0;

  constructor(private readonly els: MprElements) {}

  /**
   * Keeps the crosshair centre inside the volume. Dragging a reference line past the picture would otherwise leave the
   * centre in empty space, and the plane through it (sagittal, say) renders black with no way to see why.
   */
  private readonly keepCentreInside = (evt: Event): void => {
    const detail = (evt as CustomEvent<{ toolGroupId?: string; toolCenter?: number[] }>).detail;
    if (this.disposed || detail?.toolGroupId !== TG_MPR) return;
    const inside = clampIntoGrid(detail.toolCenter, this.voxelGrid());
    if (inside) this.crosshairs()?.setToolCenter?.(inside);
  };

  /** The main volume's voxel grid, or null before it exists. */
  private voxelGrid(): VoxelGrid | null {
    const v = this.volume as unknown as { dimensions?: ArrayLike<number>; imageData?: { worldToIndex?(w: number[]): number[]; indexToWorld?(i: number[]): number[] } } | null;
    const image = v?.imageData;
    if (!v?.dimensions || !image?.worldToIndex || !image.indexToWorld) return null;
    return {
      dimensions: v.dimensions,
      worldToIndex: (w) => Array.from(image.worldToIndex!(w)),
      indexToWorld: (i) => Array.from(image.indexToWorld!(i)),
    };
  }

  /** Creates the viewports and starts streaming the volume. Resolves when the planes are showing. */
  async start(
    series: ViewSeries, onProgress: (done: number, total: number) => void, onIncomplete?: (missing: number) => void,
  ): Promise<void> {
    const imageIds = series.images.map((i) => i.imageId);
    this.voi = readVoi(imageIds[Math.floor(imageIds.length / 2)]);
    const re = new RenderingEngine(RE_ID);
    const T = Enums.ViewportType;
    const O = Enums.OrientationAxis;
    const plane = (p: MprPlane, o: Enums.OrientationAxis) => ({ viewportId: PLANE_IDS[p], type: T.ORTHOGRAPHIC, element: this.els[p] as HTMLDivElement, defaultOptions: { orientation: o, background: BACKGROUND } });
    re.setViewports([
      plane('axial', O.AXIAL), plane('coronal', O.CORONAL), plane('sagittal', O.SAGITTAL),
      { viewportId: VOLUME_VIEWPORT_ID, type: T.VOLUME_3D, element: this.els.volume as HTMLDivElement, defaultOptions: { background: BACKGROUND } },
    ]);
    this.viewportIds = [...MPR_PLANES.map((p) => PLANE_IDS[p]), VOLUME_VIEWPORT_ID];
    this.setupTools(re.id);
    eventTarget.addEventListener(csTools.Enums.Events.CROSSHAIR_TOOL_CENTER_CHANGED, this.keepCentreInside);

    const volume = await volumeLoader.createAndCacheVolume(this.volumeId, { imageIds });
    if (this.disposed) { this.freeVolume(); return; }
    this.volume = volume as unknown as typeof this.volume;
    const total = imageIds.length;
    // Cornerstone reports to the load callback only once every slice has been tried, so the bar is fed by polling.
    this.stopProgress();
    this.progressTimer = setInterval(() => {
      if (!this.volume || this.disposed) { this.stopProgress(); return; }
      onProgress(Math.min(this.volume.framesLoaded ?? 0, total), total);
    }, 250);
    this.volume?.load(({ framesLoaded, framesProcessed }: { framesLoaded: number; framesProcessed?: number }) => {
      this.stopProgress();
      onProgress(Math.min(framesLoaded, total), total);
      if (framesLoaded >= total) this.volumeLoaded(this.volume, this.loadToken);
      // Every slice has been tried (the loader already retried the ones the server turned away) and some are still missing.
      else if ((framesProcessed ?? 0) >= total) onIncomplete?.(total - framesLoaded);
    });
    await setVolumesForViewports(re, [{ volumeId: this.volumeId }], this.viewportIds);
    if (this.disposed) return;
    for (const p of MPR_PLANES) {
      const vp = this.viewport(PLANE_IDS[p]);
      if (this.voi) vp?.setProperties({ voiRange: this.voi });
    }
    const home = (this.viewport(VOLUME_VIEWPORT_ID)?.getCamera?.() ?? {}) as { viewPlaneNormal?: number[]; viewUp?: number[] };
    this.volumeHome = home.viewPlaneNormal && home.viewUp ? { viewPlaneNormal: [...home.viewPlaneNormal], viewUp: [...home.viewUp] } : null;
    this.presetId = defaultPresetFor(series.modality);
    this.applyPreset();
    re.renderViewports(this.viewportIds);
  }

  /**
   * Adds a functional series (PET) in colour over the planes: a second volume in the same viewports, so the
   * crosshairs, scrolling and slab apply to both. Resolves once the overlay is attached; `onReady` fires when all its
   * voxels have arrived (that is when its window is suggested). Throws if it cannot be attached, leaving the planes as
   * they were.
   */
  async addOverlay(
    series: ViewSeries, style: OverlayStyle, onProgress: (done: number, total: number) => void, onReady: (r: OverlayReady) => void,
  ): Promise<void> {
    const re = getRenderingEngine(RE_ID);
    if (!re || this.disposed) throw new I18nError('fusion.notReady');
    this.removeOverlay();
    const token = ++this.overlayToken;
    const imageIds = series.images.map((i) => i.imageId);
    this.overlayStyle = { colormap: style.colormap, opacity: clampOpacity(style.opacity) };
    this.overlayRange = readVoi(imageIds[Math.floor(imageIds.length / 2)]) ?? { lower: 0, upper: 1 };
    try {
      const volume = await volumeLoader.createAndCacheVolume(this.overlayId, { imageIds });
      if (this.disposed || token !== this.overlayToken) { this.freeOverlay(); return; }
      this.overlayVolume = volume as unknown as typeof this.overlayVolume;
      await this.keepingCentre(() => addVolumesToViewports(re, [{ volumeId: this.overlayId, visibility: true }], MPR_PLANES.map((p) => PLANE_IDS[p])));
      if (this.disposed || token !== this.overlayToken) { this.removeOverlay(); return; }
      this.applyOverlayProperties();
      const total = imageIds.length;
      (volume as unknown as { load(cb?: unknown): void }).load(({ framesLoaded }: { framesLoaded: number }) => {
        if (token !== this.overlayToken || this.disposed) return;
        onProgress(Math.min(framesLoaded, total), total);
        if (framesLoaded >= total) this.overlayLoaded(volume, onReady, token);
      });
      this.renderPlanes();
    } catch (e) {
      if (token === this.overlayToken) this.removeOverlay();
      throw e instanceof Error ? e : new I18nError('fusion.addFail');
    }
  }

  /** Takes the overlay off the planes and frees its memory. Safe to call when there is none. */
  removeOverlay(): void {
    this.overlayToken++;
    const tool = this.crosshairs();
    const centre = tool?.toolCenter ? ([...tool.toolCenter] as [number, number, number]) : null;
    for (const p of MPR_PLANES) {
      const vp = getRenderingEngine(RE_ID)?.getViewport(PLANE_IDS[p]) as unknown as {
        getActors?(): { uid: string; referencedId?: string }[]; removeVolumeActors?(uids: string[], immediate?: boolean): void;
      } | undefined;
      const uid = vp?.getActors?.().find((a) => a.referencedId === this.overlayId)?.uid;
      if (uid) vp?.removeVolumeActors?.([uid]);
    }
    this.freeOverlay();
    this.overlayInitial = null;
    if (centre && tool?.setToolCenter) tool.setToolCenter(centre);
    this.renderPlanes();
  }

  /** Runs a change of the planes' volumes and puts the crosshairs back where the reader had them (the tool recomputes its centre from the cameras and can throw it to a corner). */
  private async keepingCentre(change: () => Promise<unknown> | unknown): Promise<void> {
    const tool = this.crosshairs();
    const centre = tool?.toolCenter ? ([...tool.toolCenter] as [number, number, number]) : null;
    await change();
    if (centre && tool?.setToolCenter) tool.setToolCenter(centre);
  }

  get hasOverlay(): boolean {
    return this.overlayVolume !== null;
  }

  /** Current window of the overlay. */
  overlayWindow(): Range {
    return { ...this.overlayRange };
  }

  /** Colour map and overall opacity of the overlay. */
  setOverlayStyle(style: Partial<OverlayStyle>): void {
    this.overlayStyle = { colormap: style.colormap ?? this.overlayStyle.colormap, opacity: clampOpacity(style.opacity ?? this.overlayStyle.opacity) };
    if (this.overlayVolume) { this.applyOverlayProperties(); this.renderPlanes(); }
  }

  /** Window of the overlay, as centre and width (the overlay's own units). */
  setOverlayWindow(center: number, width: number): void {
    this.overlayRange = windowToRange(center, width);
    if (this.overlayVolume) { this.applyOverlayProperties(); this.renderPlanes(); }
  }

  /** Back to the window the overlay opened with. */
  resetOverlayWindow(): Range | null {
    if (!this.overlayInitial) return null;
    this.overlayRange = { ...this.overlayInitial };
    if (this.overlayVolume) { this.applyOverlayProperties(); this.renderPlanes(); }
    return this.overlayRange;
  }

  /**
   * Suggests the overlay's window once its voxels can be read. The last frame's callback can arrive before the
   * volume has assembled its scalar data, so the read is retried briefly instead of giving up.
   */
  private overlayLoaded(volume: unknown, onReady: (r: OverlayReady) => void, token: number, attempt = 0): void {
    if (token !== this.overlayToken || this.disposed) return;
    const data = readVoxels(volume);
    if (!data) {
      if (attempt < 30) setTimeout(() => this.overlayLoaded(volume, onReady, token, attempt + 1), 100);
      return;
    }
    const span = valueRange(data);
    const range = suggestOverlayRange(data);
    if (!span || !range) return; // blank or flat volume: nothing to window, keep the window from the metadata
    this.overlayRange = range;
    this.overlayInitial = { ...range };
    this.applyOverlayProperties();
    this.renderPlanes();
    onReady({ range, data: span });
  }

  /** (Re)applies colour map, opacity and window to the overlay in every plane. */
  private applyOverlayProperties(): void {
    const { colormap, opacity } = this.overlayStyle;
    for (const p of MPR_PLANES) {
      this.viewport(PLANE_IDS[p])?.setProperties({
        colormap: { name: colormapName(colormap), opacity, opacityMapping: overlayOpacityMapping(this.overlayRange) },
        voiRange: this.overlayRange,
      }, this.overlayId);
    }
  }

  private renderPlanes(): void {
    for (const p of MPR_PLANES) this.viewport(PLANE_IDS[p])?.render();
  }

  private freeOverlay(): void {
    try { this.overlayVolume?.cancelLoading?.(); } catch { /* not loading */ }
    try { cache.removeVolumeLoadObject(this.overlayId); } catch { /* not cached */ }
    this.overlayVolume = null;
  }

  private setupTools(renderingEngineId: string): void {
    for (const cls of [csTools.CrosshairsTool, csTools.StackScrollTool, csTools.WindowLevelTool, csTools.ZoomTool, csTools.PanTool, csTools.TrackballRotateTool, csTools.VolumeCroppingTool]) {
      try { csTools.addTool(cls as never); } catch { /* already registered */ }
    }
    const B = csTools.Enums.MouseBindings;
    this.destroyToolGroups();
    const mpr = ToolGroupManager.createToolGroup(TG_MPR);
    const vol = ToolGroupManager.createToolGroup(TG_3D);
    if (!mpr || !vol) throw new I18nError('err.mprTools');
    for (const p of MPR_PLANES) mpr.addViewport(PLANE_IDS[p], renderingEngineId);
    vol.addViewport(VOLUME_VIEWPORT_ID, renderingEngineId);

    mpr.addTool(csTools.CrosshairsTool.toolName, {
      getReferenceLineColor: (viewportId: string) => PLANE_COLORS[(MPR_PLANES.find((p) => PLANE_IDS[p] === viewportId) ?? 'axial')],
      getReferenceLineControllable: () => true,
      getReferenceLineDraggableRotatable: () => true,
      getReferenceLineSlabThicknessControlsOn: () => true,
    });
    mpr.addTool(csTools.StackScrollTool.toolName);
    mpr.addTool(csTools.WindowLevelTool.toolName);
    mpr.addTool(csTools.ZoomTool.toolName);
    mpr.addTool(csTools.PanTool.toolName);
    mpr.setToolActive(csTools.CrosshairsTool.toolName, { bindings: [{ mouseButton: B.Primary }] });
    mpr.setToolActive(csTools.WindowLevelTool.toolName, { bindings: [{ mouseButton: B.Secondary }] });
    mpr.setToolActive(csTools.PanTool.toolName, { bindings: [{ mouseButton: B.Auxiliary }] });
    mpr.setToolActive(csTools.StackScrollTool.toolName, { bindings: [{ mouseButton: B.Wheel }] });
    mpr.setToolActive(csTools.ZoomTool.toolName, { bindings: [{ mouseButton: B.Primary, modifierKey: csTools.Enums.KeyboardBindings.Ctrl }] });

    vol.addTool(csTools.TrackballRotateTool.toolName);
    vol.addTool(csTools.ZoomTool.toolName);
    vol.addTool(csTools.PanTool.toolName);
    vol.addTool(csTools.VolumeCroppingTool.toolName, { initialCropFactor: CROP_START, showCornerSpheres: true });
    vol.setToolActive(csTools.TrackballRotateTool.toolName, { bindings: [{ mouseButton: B.Primary }] });
    vol.setToolActive(csTools.ZoomTool.toolName, { bindings: [{ mouseButton: B.Secondary }, { mouseButton: B.Wheel }] });
    vol.setToolActive(csTools.PanTool.toolName, { bindings: [{ mouseButton: B.Auxiliary }] });
  }

  viewport(id: string): SlabViewport | undefined {
    return getRenderingEngine(RE_ID)?.getViewport(id) as unknown as SlabViewport | undefined;
  }

  /** The viewport of a plane, for the AI mask layer. */
  planeViewport(p: MprPlane): SlabViewport | undefined {
    return this.viewport(PLANE_IDS[p]);
  }

  /** The crosshair tool of the three planes (it owns the shared centre point and the slab handles). */
  private crosshairs(): CrosshairsLike | undefined {
    return ToolGroupManager.getToolGroup(TG_MPR)?.getToolInstance(csTools.CrosshairsTool.toolName) as unknown as CrosshairsLike | undefined;
  }

  /** Thickness of the reformatted slab in mm (1 = a plain slice) and how it is combined. */
  setSlab(mm: number, blend: MprBlend): void {
    const B = Enums.BlendModes;
    const thickness = SLAB_STEPS_MM.includes(mm) ? mm : 1;
    const mode = thickness === 1 ? B.COMPOSITE : blend === 'mip' ? B.MAXIMUM_INTENSITY_BLEND : blend === 'minip' ? B.MINIMUM_INTENSITY_BLEND : B.AVERAGE_INTENSITY_BLEND;
    const tool = this.crosshairs();
    // Changing the slab makes the crosshair tool recompute its centre from the cameras, which can throw it to the
    // volume corner: keep the point the reader was looking at.
    const centre = tool?.toolCenter ? ([...tool.toolCenter] as [number, number, number]) : null;
    for (const p of MPR_PLANES) {
      const vp = this.viewport(PLANE_IDS[p]);
      if (!vp) continue;
      vp.setBlendMode(mode);
      if (tool?.setSlabThickness) tool.setSlabThickness(vp, thickness); else vp.setSlabThickness(thickness);
    }
    if (centre && tool?.setToolCenter) tool.setToolCenter(centre);
    for (const p of MPR_PLANES) this.viewport(PLANE_IDS[p])?.render();
  }

  setPreset(id: string): void {
    this.presetId = id;
    this.applyPreset();
    this.applyQuality();
    this.viewport(VOLUME_VIEWPORT_ID)?.render();
  }

  /**
   * Gives the 3D view its preset. CT presets are written in Hounsfield units and are used as they are; MR (and PET)
   * values depend on the scanner and sequence, so once the whole volume is in, those presets are stretched so that
   * their bright end sits on the series' own bright end. Until then the preset is applied as drawn.
   */
  private applyPreset(): void {
    const vp = this.viewport(VOLUME_VIEWPORT_ID);
    const def = VR_PRESETS.find((p) => p.id === this.presetId);
    if (!vp || !def) return;
    const base = CONSTANTS.VIEWPORT_PRESETS.find((p) => p.name === def.id);
    if (base && def.scaleTo && this.bright) vp.setProperties({ preset: scalePreset(base, def.scaleTo, this.bright) as never });
    else vp.setProperties({ preset: def.id });
  }

  /** Measures the series once all its slices are in and re-applies the current preset scaled to it. */
  private stopProgress(): void {
    if (this.progressTimer !== null) clearInterval(this.progressTimer);
    this.progressTimer = null;
  }

  private volumeLoaded(volume: unknown, token: number, attempt = 0): void {
    if (token !== this.loadToken || this.disposed) return;
    const data = readVoxels(volume);
    if (!data) {
      if (attempt < 30) setTimeout(() => this.volumeLoaded(volume, token, attempt + 1), 100);
      return;
    }
    this.bright = brightEnd(data);
    if (this.bright) {
      this.applyPreset();
      this.viewport(VOLUME_VIEWPORT_ID)?.render();
    }
  }

  /**
   * Shows or hides the crop box of the 3D view: handles on the six faces and the corners that are dragged to cut
   * the volume away (ribs, table, a side of the head...). Hiding it puts the whole volume back; showing it again brings
   * the box back where it was left.
   */
  setCrop(on: boolean): void {
    const group = ToolGroupManager.getToolGroup(TG_3D);
    if (!group || on === this.cropOn || this.disposed || !this.viewport(VOLUME_VIEWPORT_ID)) return;
    const name = csTools.VolumeCroppingTool.toolName;
    const B = csTools.Enums.MouseBindings;
    const tool = group.getToolInstance(name) as { setClippingPlanesVisible?(v: boolean): void } | undefined;
    try {
      if (on) {
        // Cornerstone gives a mouse press to the first active tool bound to the button, so the rotate tool must step
        // aside: the crop tool grabs a handle when one is pressed and otherwise rotates the model itself.
        group.setToolPassive(csTools.TrackballRotateTool.toolName);
        // Activating the tool builds the box on first use but leaves it hidden; showing it applies the cut.
        group.setToolActive(name, { bindings: [{ mouseButton: B.Primary }] });
        tool?.setClippingPlanesVisible?.(true);
      } else {
        tool?.setClippingPlanesVisible?.(false);
        group.setToolDisabled(name); // no invisible handle can then catch a drag meant to rotate the model
        group.setToolActive(csTools.TrackballRotateTool.toolName, { bindings: [{ mouseButton: B.Primary }] });
      }
      this.cropOn = on;
    } catch {
      // Never leave the 3D pane without a rotate tool: fall back to the plain, uncropped view.
      this.cropOn = false;
      try {
        tool?.setClippingPlanesVisible?.(false);
        group.setToolDisabled(name);
        group.setToolActive(csTools.TrackballRotateTool.toolName, { bindings: [{ mouseButton: B.Primary }] });
      } catch { /* nothing more can be done */ }
    }
    this.viewport(VOLUME_VIEWPORT_ID)?.render();
  }

  get cropping(): boolean { return this.cropOn; }

  /** Turns the 3D model to one of the standard views and fits it to the pane. */
  setView(id: string): void {
    const view = vrView(id);
    const vp = this.viewport(VOLUME_VIEWPORT_ID) as unknown as { setCamera?(c: Record<string, unknown>): void; resetCamera?(o?: Record<string, unknown>): void; render(): void } | undefined;
    if (!view || !vp?.setCamera) return;
    vp.setCamera({ viewPlaneNormal: view.normal, viewUp: view.up });
    vp.resetCamera?.({ resetOrientation: false, resetRotation: false });
    vp.render();
  }

  /** The 3D view as a PNG, or `null` when it has nothing drawn yet. */
  async captureVolume(): Promise<Blob | null> {
    const vp = this.viewport(VOLUME_VIEWPORT_ID);
    vp?.render();
    const canvas = this.els.volume.querySelector('canvas');
    if (!canvas || !canvas.width || !canvas.height) return null;
    return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  }

  /** How finely the 3D view samples the volume. Sharper levels cost more graphics work; the finest are capped so a ray never runs out of samples. */
  setVolumeQuality(quality: VrQuality): void {
    this.quality = quality;
    this.applyQuality();
  }

  private applyQuality(): void {
    const vp = this.viewport(VOLUME_VIEWPORT_ID) as unknown as { setSampleDistanceMultiplier?(m: number): void } | undefined;
    const image = (this.volume as unknown as { imageData?: { getSpacing?(): number[]; getBounds?(): number[] } } | null)?.imageData;
    const b = image?.getBounds?.();
    const diagonal = b && b.length >= 6 ? Math.hypot(b[1] - b[0], b[3] - b[2], b[5] - b[4]) : 0;
    vp?.setSampleDistanceMultiplier?.(sampleMultiplier(this.quality, image?.getSpacing?.(), diagonal));
  }

  setWindow(center: number, width: number): void {
    for (const p of MPR_PLANES) {
      const vp = this.viewport(PLANE_IDS[p]);
      vp?.setProperties({ voiRange: { lower: center - width / 2, upper: center + width / 2 } });
      vp?.render();
    }
  }

  /** Back to the opening position, window and slab. */
  reset(): void {
    for (const id of this.viewportIds) {
      const vp = this.viewport(id);
      if (id === VOLUME_VIEWPORT_ID && this.volumeHome) vp?.setCamera?.({ ...this.volumeHome });
      vp?.resetCamera();
    }
    for (const p of MPR_PLANES) {
      if (this.voi) this.viewport(PLANE_IDS[p])?.setProperties({ voiRange: this.voi });
    }
    this.setSlab(1, 'avg');
    this.setCrop(false);
    this.resetOverlayWindow();
    this.crosshairs()?.resetCrosshairs?.();
    getRenderingEngine(RE_ID)?.renderViewports(this.viewportIds);
  }

  /**
   * Fits every view to its element again and refits the picture. Cornerstone ignores the call while one of its own
   * frames is pending (it does so silently, and often during streaming), so this says whether all views now match;
   * when it returns false, call it again a moment later.
   */
  resize(): boolean {
    const re = getRenderingEngine(RE_ID);
    if (!re) return true;
    re.resize(true, false);
    const ratio = window.devicePixelRatio || 1;
    return this.viewportIds.every((id) => {
      const el = re.getViewport(id)?.element;
      const canvas = el?.querySelector('canvas');
      if (!el || !canvas || !el.clientWidth || !el.clientHeight) return true;
      return Math.abs(canvas.width - Math.round(el.clientWidth * ratio)) <= 1 && Math.abs(canvas.height - Math.round(el.clientHeight * ratio)) <= 1;
    });
  }

  dispose(): void {
    this.disposed = true;
    this.stopProgress();
    this.cropOn = false;
    this.loadToken++;
    this.overlayToken++;
    eventTarget.removeEventListener(csTools.Enums.Events.CROSSHAIR_TOOL_CENTER_CHANGED, this.keepCentreInside);
    this.destroyToolGroups();
    try { getRenderingEngine(RE_ID)?.destroy(); } catch { /* already gone */ }
    this.freeOverlay();
    this.freeVolume();
  }

  private destroyToolGroups(): void {
    for (const id of [TG_MPR, TG_3D]) {
      if (ToolGroupManager.getToolGroup(id)) ToolGroupManager.destroyToolGroup(id);
    }
  }

  private freeVolume(): void {
    try { cache.removeVolumeLoadObject(this.volumeId); } catch { /* not cached */ }
    this.volume = null;
  }
}
