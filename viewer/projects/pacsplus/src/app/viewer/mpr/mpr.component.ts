import { DecimalPipe } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, ElementRef, HostListener, OnDestroy, afterNextRender, computed, effect, inject, input, output, signal, viewChild,
} from '@angular/core';
import { Enums } from '@cornerstonejs/core';
import { IconComponent } from '../../ui/icon.component';
import { PrefsService } from '../../core/prefs.service';
import { I18nError, I18nService } from '../../core/i18n/i18n.service';
import { TPipe } from '../../core/i18n/t.pipe';
import { EN, type TranslationKey } from '../../core/i18n/en';
import { MessageService } from '../../ui/messages.service';
import { ViewSeries } from '../exam.model';
import { AiFindings } from '../ai/ai-findings.service';
import { MaskLayer, MaskSource, PlaneViewport } from '../ai/mask-layer';
import { DEFAULT_FUSION_COLORMAP, DEFAULT_FUSION_OPACITY, FUSION_COLORMAPS, FUSION_CONFIRM_MB, Range, checkFusion, rangeToWindow } from './fusion';
import { MPR_TOOLS, MprTool, mprToolFor } from './mpr-tools';
import { bodyRegions, groupWindows } from './mpr-window';
import { Tag, str } from '../../core/dicom-json';
import { toolLabel } from '../tools';
import { DEFAULT_VR_QUALITY, VrQuality, isVrQuality } from './vr-quality';
import { MPR_LAYOUTS, PaneId, isMprLayout, mprLayout, shownPanes, templateAreas } from './mpr-layout';
import { MPR_PLANES, MprBlend, MprController, MprPlane, OverlayReady, PLANE_COLORS } from './mpr-controller';
import { presetsFor } from './vr-presets';
import { VR_VIEWS, isVrViewId } from './vr-views';
import { DesktopBridge } from '../../core/desktop-bridge.service';

const SLABS: readonly { mm: number; label: TranslationKey | string }[] = [
  { mm: 1, label: 'mpr.thin' }, { mm: 3, label: '3 mm' }, { mm: 5, label: '5 mm' }, { mm: 10, label: '10 mm' }, { mm: 20, label: '20 mm' }, { mm: 40, label: '40 mm' },
];
const BLENDS: readonly { id: MprBlend; label: TranslationKey | string; hint: TranslationKey }[] = [
  { id: 'avg', label: 'mpr.avg', hint: 'mpr.avgHint' },
  { id: 'mip', label: 'MIP', hint: 'mpr.mipHint' },
  { id: 'minip', label: 'MinIP', hint: 'mpr.minipHint' },
];

/** Attempts (60 ms apart, so about six seconds) to get the views to the new size before giving up; a slow frame on a weak graphics card can hold Cornerstone up that long. */
const MAX_REFIT_TRIES = 100;

/** Full-stage reformatted view: axial / coronal / sagittal planes with linked crosshairs and a 3D volume rendering. */
@Component({
    selector: 'pp-mpr',
    imports: [IconComponent, DecimalPipe, TPipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
    <header class="bar">
      <span class="badge"><pp-icon name="mpr" /></span>
      <div class="ttl">
        <strong>MPR · 3D</strong>
        <span class="sub">Se {{ series().number }} {{ series().description }} · {{ 'mpr.slices' | t: { n: series().images.length } }}</span>
      </div>

      <div class="ctl">
      <div class="grp" role="group" [attr.aria-label]="'mpr.slabAria' | t">
        <span class="gl">{{ 'mpr.slab' | t }}</span>
        @for (s of slabs; track s.mm) {
          <button type="button" [class.on]="slab() === s.mm" [title]="s.mm === 3 ? ('mpr.slab3Title' | t) : ''" (click)="setSlab(s.mm)">{{ labelOf(s.label) }}</button>
        }
      </div>
      <div class="grp" role="group" [attr.aria-label]="'mpr.slabModeAria' | t" [class.dis]="slab() === 1">
        @for (b of blends; track b.id) {
          <button type="button" [class.on]="slab() !== 1 && blend() === b.id" [disabled]="slab() === 1" [title]="b.hint | t" (click)="setBlend(b.id)">{{ labelOf(b.label) }}</button>
        }
      </div>
      @if (windows().length) {
        <label class="grp sel">
          <span class="gl">{{ 'mpr.wl' | t }}</span>
          <select (change)="setWindow($event)" [attr.aria-label]="'mpr.wlAria' | t">
            <option value="" [selected]="windowId() === ''">0 · {{ 'mpr.opening' | t }}</option>
            @if (windowId() === 'custom') { <option value="custom" [selected]="true" disabled>{{ 'mpr.wlCustom' | t }}</option> }
            <optgroup [label]="'mpr.wlForExam' | t">
              @for (w of windowGroups().suggested; track w.id) { <option [value]="w.id" [selected]="w.id === windowId()">{{ keyOf(w.id) }}{{ w.name }}</option> }
            </optgroup>
            @if (windowGroups().other.length) {
              <optgroup [label]="'mpr.wlOther' | t">
                @for (w of windowGroups().other; track w.id) { <option [value]="w.id" [selected]="w.id === windowId()">{{ keyOf(w.id) }}{{ w.name }}</option> }
              </optgroup>
            }
          </select>
        </label>
      }
      <button type="button" class="chipbtn" [class.on]="inverted()" [attr.aria-pressed]="inverted()" [title]="toolName('invert') + ' (I)'" [attr.aria-label]="toolName('invert')" (click)="toggleInvert()"><pp-icon name="invert" /></button>

      <div class="grp tools" role="group" [attr.aria-label]="'mpr.toolsAria' | t">
        @for (d of tools; track d.id) {
          <button type="button" [class.on]="tool() === d.id" [attr.aria-pressed]="tool() === d.id" [title]="(d.labelKey | t) + ' (' + d.key + ')'" [attr.aria-label]="d.labelKey | t" (click)="chooseTool(d.id)"><pp-icon [name]="d.icon" /></button>
        }
        <button type="button" class="txt" [title]="'mpr.clearMeasuresTitle' | t" (click)="clearMeasurements()">{{ 'mpr.clearMeasures' | t }}</button>
      </div>
      <label class="grp sel">
        <span class="gl">3D</span>
        <select (change)="setPreset($event)" [attr.aria-label]="'mpr.3dAria' | t">
          @for (p of presets(); track p.id) { <option [value]="p.id" [selected]="p.id === preset()">{{ p.labelKey | t }}</option> }
        </select>
      </label>

      <div class="grp" role="group" [attr.aria-label]="'mpr.viewsAria' | t">
        @for (v of views; track v.id) {
          <button type="button" [title]="v.titleKey | t" [attr.aria-label]="v.titleKey | t" (click)="setView(v.id)">{{ v.letter }}</button>
        }
      </div>

      <label class="grp sel" [title]="'mpr.vqHint' | t">
        <span class="gl">{{ 'mpr.vq' | t }}</span>
        <select (change)="setQuality($event)" [attr.aria-label]="'mpr.vqAria' | t">
          @for (q of qualities; track q.id) { <option [value]="q.id" [selected]="q.id === quality()">{{ q.key | t }}</option> }
        </select>
      </label>

      <label class="grp sel lay">
        <span class="gl">{{ 'mpr.layout' | t }}</span>
        <select (change)="setLayout($event)" [attr.aria-label]="'mpr.layoutAria' | t" [title]="layout().label | t">
          @for (l of layouts; track l.id) { <option [value]="l.id" [selected]="l.id === layout().id">{{ l.label | t }}</option> }
        </select>
      </label>
      </div>

      <div class="act">
      @if (overlays().length) {
        <button type="button" class="chipbtn fuse" [class.on]="fusion() !== 'off'" [attr.aria-pressed]="fusion() !== 'off'" [title]="'fusion.btnTitle' | t" (click)="toggleFusion()">
          <pp-icon name="layers" /> {{ 'fusion.btn' | t }}
        </button>
      }
      @if (ai.available()) {
        <button type="button" class="chipbtn" [class.on]="ai.visible()" [title]="'mpr.aiTitle' | t" (click)="ai.visible.set(!ai.visible())">
          <pp-icon name="ai" /> AI
        </button>
      }
      <button type="button" class="chipbtn" [class.on]="crop()" [attr.aria-pressed]="crop()" [title]="'mpr.cropTitle' | t" (click)="toggleCrop()">{{ 'mpr.crop' | t }}</button>
      <button type="button" class="chipbtn" [title]="'mpr.captureTitle' | t" (click)="captureVolume()">{{ 'mpr.capture' | t }}</button>
      <button type="button" class="chipbtn" [title]="'mpr.resetTitle' | t" (click)="reset()"><pp-icon name="reset" /> {{ 'mpr.reset' | t }}</button>
      <button type="button" class="chipbtn exit" [title]="'mpr.closeTitle' | t" (click)="closed.emit()"><pp-icon name="close" /> {{ 'mpr.close' | t }}</button>
      </div>
    </header>

    @if (fusion() !== 'off') {
      <div class="fusebar" role="group" [attr.aria-label]="'fusion.aria' | t">
        <span class="gl">{{ overlaySeries()?.modality }}</span>
        @if (overlays().length > 1) {
          <label class="grp sel">
            <select (change)="chooseOverlay($event)" [attr.aria-label]="'fusion.fusedAria' | t">
              @for (o of overlays(); track o.key) { <option [value]="o.key" [selected]="o.key === overlaySeries()?.key">Se {{ o.number }} {{ o.description }}</option> }
            </select>
          </label>
        } @else {
          <span class="fname" [title]="overlaySeries()?.description ?? ''">Se {{ overlaySeries()?.number }} {{ overlaySeries()?.description }}</span>
        }
        @if (fusion() === 'error') {
          <span class="ferr" role="alert"><pp-icon name="warning" /> {{ fusionError() }}</span>
        } @else {
          <label class="sl"><span>{{ 'fusion.opacity' | t }}</span>
            <input type="range" min="0" max="100" step="1" [value]="opacity() * 100" (input)="setOpacity($event)" [attr.aria-label]="'fusion.opacityAria' | t" />
            <output>{{ (opacity() * 100).toFixed(0) }}%</output>
          </label>
          <label class="grp sel">
            <span class="gl">{{ 'fusion.colour' | t }}</span>
            <select (change)="setColormap($event)" [attr.aria-label]="'fusion.colourAria' | t">
              @for (c of colormaps; track c.id) { <option [value]="c.id" [selected]="c.id === colormap()">{{ c.labelKey | t }}</option> }
            </select>
          </label>
          @if (petWindow(); as w) {
            <label class="sl"><span>{{ 'fusion.level' | t }}</span>
              <input type="range" [min]="w.min" [max]="w.max" [step]="w.step" [value]="w.center" (input)="setOverlayLevel($event)" [attr.aria-label]="'fusion.levelAria' | t" />
              <output>{{ w.center | number: '1.0-2' }}</output>
            </label>
            <label class="sl"><span>{{ 'fusion.width' | t }}</span>
              <input type="range" [min]="w.step" [max]="w.max - w.min" [step]="w.step" [value]="w.width" (input)="setOverlayWidth($event)" [attr.aria-label]="'fusion.widthAria' | t" />
              <output>{{ w.width | number: '1.0-2' }}</output>
            </label>
            <button type="button" class="chipbtn small" [title]="'fusion.resetWlTitle' | t" (click)="resetOverlayWindow()">{{ 'fusion.resetWl' | t }}</button>
          }
          @if (fusion() === 'loading') { <span class="fload">{{ 'fusion.loading' | t: { pct: fusionProgress() } }}</span> }
        }
      </div>
    }
    @if (state() === 'ready' && progress() < 100) {
      <div class="stream" role="status" aria-live="polite">
        @if (missing() > 0) {
          <span>{{ 'mpr.incomplete' | t: { n: missing() } }}</span>
          <div class="track"><div [style.width.%]="progress()"></div></div>
          <span class="dim">{{ 'mpr.incompleteHint' | t }}</span>
        } @else {
          <span>{{ 'mpr.streaming' | t: { pct: progress() } }}</span>
          <div class="track"><div [style.width.%]="progress()"></div></div>
          <span class="dim">{{ 'mpr.streamHint' | t }}</span>
        }
      </div>
    }
    <div class="grid" [class.busy]="state() !== 'ready'" [style.grid-template-columns]="layout().columns" [style.grid-template-rows]="layout().rows" [style.grid-template-areas]="areas()">
      @for (p of planes; track p) {
        <div class="pane" [class.off]="!shown().has(p)" [attr.aria-hidden]="shown().has(p) ? null : 'true'" [style.grid-area]="p" [style.--pc]="colors[p]">
          <div class="cs" #pane [attr.data-plane]="p"></div>
          <span class="tag"><i></i>{{ p }}</span>
          @if (level(); as l) {
            <span class="wl">W {{ l.width | number: '1.0-0' : 'en-US' }} · L {{ l.center | number: '1.0-0' : 'en-US' }} · {{ windowName() }}@if (inverted()) { · {{ toolName('invert') }} }</span>
          }
        </div>
      }
      <div class="pane vol" [class.off]="!shown().has('volume')" [attr.aria-hidden]="shown().has('volume') ? null : 'true'" [style.grid-area]="'volume'">
        <div class="cs" #vol></div>
        <span class="tag"><i class="v"></i>3D · {{ presetLabel() }}</span>
      </div>

      @if (state() === 'loading') {
        <div class="veil">
          <div class="spin" aria-hidden="true"></div>
          <div>{{ 'mpr.building' | t: { pct: progress() } }}</div>
          <div class="track"><div [style.width.%]="progress()"></div></div>
        </div>
      }
      @if (state() === 'error') {
        <div class="veil err" role="alert"><pp-icon name="warning" /><div>{{ error() }}</div></div>
      }
      @if (state() === 'lost') {
        <div class="veil err" role="alert">
          <pp-icon name="warning" />
          <div>{{ 'mpr.graphicsLost' | t }}</div>
          <button type="button" class="chipbtn" (click)="reload.emit()">{{ 'mpr.reload' | t }}</button>
        </div>
      }
    </div>

    <footer class="hint">
      <span><b>{{ 'mpr.keyLeft' | t }}</b> {{ (tool() === 'crosshairs' ? 'mpr.doCrosshairs' : 'mpr.doMeasure') | t }}</span><span><b>{{ 'mpr.keyRight' | t }}</b> {{ 'mpr.doWindow' | t }}</span><span><b>{{ 'mpr.keyWheel' | t }}</b> {{ 'mpr.doScroll' | t }}</span><span><b>{{ 'mpr.keyMiddle' | t }}</b> {{ 'mpr.doPan' | t }}</span><span><b>{{ 'mpr.keyCtrlLeft' | t }}</b> {{ 'mpr.doZoom' | t }}</span>
      <span class="grow"></span>
      @if (tool() === 'crosshairs') { <span>{{ 'mpr.dragHint' | t }}</span> } @else { <span class="note" role="status">{{ 'mpr.measureNotSaved' | t }}</span> }
    </footer>
  `,
    styles: [`
    :host { position: absolute; inset: 0; z-index: 20; display: flex; flex-direction: column; background: #101012; container-type: inline-size; }
    .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; padding: 5px 8px; background: linear-gradient(#55565b, #3c3d41); border-bottom: 1px solid #000; }
    /* Narrow window: title and actions share the first row (actions at the right), the controls wrap on the rows below. */
    .act { order: 1; margin-left: auto; flex: none; display: flex; align-items: center; gap: 6px; }
    .ctl { order: 2; flex: 1 1 100%; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
    /* Wide window: everything in one row, the actions at the far right. */
    @container (min-width: 1650px) {
      .ctl { order: 1; flex: 1 1 0; }
      .act { order: 2; margin-left: 0; }
    }
    .badge { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 6px; font-size: 17px; color: #fff; background: linear-gradient(135deg, #3d8fd8, #7a5cff); box-shadow: 0 0 0 1px rgba(255, 255, 255, .15) inset, 0 2px 8px rgba(61, 143, 216, .45); }
    .ttl { display: flex; flex-direction: column; line-height: 1.2; min-width: 0; max-width: 220px; }
    .ttl strong { color: #fff; letter-spacing: .3px; }
    .sub { color: #cfd0d4; font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .grp { display: inline-flex; align-items: stretch; border: 1px solid #000; border-radius: 3px; overflow: hidden; background: #4b4c51; }
    .grp.dis { opacity: .55; }
    .gl { display: grid; place-items: center; padding: 0 7px; background: #2f3033; color: #a9abb0; font-size: 10.5px; text-transform: uppercase; letter-spacing: .4px; }
    .grp button { background: #4b4c51; color: #e1e2e4; border: 0; border-left: 1px solid #1e1e20; padding: 4px 9px; cursor: default; transition: background .12s; }
    .grp button:hover:not(:disabled) { background: #5d5f65; }
    .grp button.on { background: var(--pp-accent); color: #fff; box-shadow: inset 0 -2px 0 var(--pp-accent-light); }
    .grp button:disabled { cursor: not-allowed; }
    .tools button { display: inline-flex; align-items: center; padding: 3px 8px; }
    .tools button.txt { font-size: 11px; }
    .wl { position: absolute; left: 8px; bottom: 6px; z-index: 3; padding: 2px 8px; border-radius: 3px; background: rgba(27, 27, 28, .7); color: #e8e9eb; font-size: 11px; font-variant-numeric: tabular-nums; pointer-events: none; }
    .sel select { background: #4b4c51; color: #e1e2e4; border: 0; border-left: 1px solid #1e1e20; padding: 3px 6px; font: inherit; }
    .lay select { max-width: 160px; text-overflow: ellipsis; }
    .grow { flex: 1; }
    .chipbtn { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border: 1px solid #1e1e20; border-radius: 3px; background: #5a5c61; color: #e1e2e4; cursor: default; transition: background .12s, box-shadow .12s; }
    .chipbtn:hover { background: #6c6e74; }
    .chipbtn.on { background: linear-gradient(135deg, #3d8fd8, #7a5cff); border-color: #78b6ea; color: #fff; box-shadow: 0 0 8px rgba(102, 176, 240, .4); }
    .chipbtn.exit:hover { background: #d9534f; border-color: #ff8a86; }

    .chipbtn.small { padding: 2px 8px; font-size: 11px; }
    .fusebar { display: flex; align-items: center; gap: 10px; padding: 4px 10px; background: #2f2f31; border-bottom: 1px solid #000; flex-wrap: wrap; color: var(--pp-text); }
    .fusebar .gl { border-radius: 3px; background: #7a3b2a; color: #ffd9c9; padding: 2px 7px; font-weight: 600; }
    .fname { color: #cfd0d4; max-width: 240px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .sl { display: inline-flex; align-items: center; gap: 6px; color: var(--pp-text-dim); font-size: 11px; }
    .sl input[type=range] { width: 110px; accent-color: var(--pp-accent); }
    .sl output { min-width: 42px; color: var(--pp-text); font-variant-numeric: tabular-nums; }
    .ferr { display: inline-flex; align-items: center; gap: 6px; color: #ffd0ce; }
    .ferr pp-icon { color: var(--pp-danger); }
    .fload { color: #b9d6f2; }
    .grid { position: relative; flex: 1; min-height: 0; display: grid; gap: 2px; background: #1a1a1c; overflow: hidden; }
    .grid.busy .pane { opacity: .35; }
    .pane { position: relative; min-width: 0; min-height: 0; background: #000; overflow: hidden; border-top: 2px solid var(--pc, #3d8fd8); transition: opacity .2s; }
    .pane.vol { --pc: #7a5cff; }
    /* A view the layout leaves out keeps its viewport (never zero-sized) but is out of sight and out of the way. */
    .pane.off { position: absolute; left: -9999px; top: 0; width: 64px; height: 64px; visibility: hidden; pointer-events: none; }
    .cs { position: absolute; inset: 0; }
    .tag { position: absolute; left: 8px; top: 6px; z-index: 3; display: inline-flex; align-items: center; gap: 6px; padding: 2px 9px 2px 7px; border-radius: 10px; background: rgba(27, 27, 28, .78); border: 1px solid rgba(255, 255, 255, .12); color: #f0e68c; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .6px; pointer-events: none; backdrop-filter: blur(2px); }
    .tag i { width: 8px; height: 8px; border-radius: 50%; background: var(--pc); box-shadow: 0 0 6px var(--pc); }
    .tag i.v { background: #7a5cff; box-shadow: 0 0 6px #7a5cff; }

    .veil { position: absolute; inset: 0; z-index: 10; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; color: #e1e2e4; background: rgba(16, 16, 18, .72); }
    .veil.err { color: #ffd0ce; }
    .veil.err pp-icon { font-size: 28px; color: #d9534f; }
    .spin { width: 30px; height: 30px; border-radius: 50%; border: 3px solid #3b3c3f; border-top-color: var(--pp-accent-light); animation: sp 0.9s linear infinite; }
    @keyframes sp { to { transform: rotate(360deg); } }
    .track { width: 240px; height: 5px; border-radius: 3px; background: #3b3c3f; overflow: hidden; }
    .track div { height: 100%; background: linear-gradient(90deg, #3d8fd8, #66b0f0); transition: width .2s; }

    .stream { display: flex; align-items: center; gap: 12px; padding: 3px 10px; background: #2f3a46; border-bottom: 1px solid #000; color: #b9d6f2; font-size: 11px; }
    .stream .track { width: 180px; height: 4px; }
    .stream .dim { color: #8fa6bd; }
    .hint { display: flex; gap: 14px; padding: 3px 10px; background: #2b2b2d; border-top: 1px solid #000; color: #a9abb0; font-size: 11px; white-space: nowrap; overflow: hidden; }
    .hint b { color: #ffd27a; font-weight: 600; }
    .hint .note { color: #ffd27a; }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  `]
})
export class MprComponent implements OnDestroy {
  readonly series = input.required<ViewSeries>();
  readonly closed = output<void>();
  /** Asks the viewer to build these views again from nothing. */
  readonly reload = output<void>();
  /** Functional series (PET) that can be fused onto `series`, best first; empty when there is none to offer. */
  readonly overlays = input<ViewSeries[]>([]);
  /** Fuse the best overlay as soon as the planes are up (opened from the PET series). */
  readonly fuse = input(false);
  /** The exam's description, used with the series' own text to offer the windows of that body part first. */
  readonly study = input('');

  readonly ai = inject(AiFindings);
  private readonly prefs = inject(PrefsService);
  private readonly messages = inject(MessageService);
  private readonly i18n = inject(I18nService);
  private readonly bridge = inject(DesktopBridge);
  readonly views = VR_VIEWS;

  private readonly paneEls = viewChild.required<ElementRef<HTMLElement>>('pane');
  private readonly volEl = viewChild.required<ElementRef<HTMLElement>>('vol');

  readonly planes = MPR_PLANES;
  readonly colors = PLANE_COLORS;
  readonly slabs = SLABS;
  readonly blends = BLENDS;
  readonly slab = signal(1);
  readonly blend = signal<MprBlend>('mip');
  readonly state = signal<'loading' | 'ready' | 'error' | 'lost'>('loading');
  readonly progress = signal(0);
  /** Slices that could not be loaded even after retrying; 0 while the volume is complete or still arriving. */
  readonly missing = signal(0);
  readonly error = signal('');
  readonly preset = signal('');
  /** Whether the 3D view's crop box is on. */
  readonly crop = signal(false);
  readonly layouts = MPR_LAYOUTS;
  readonly layout = computed(() => mprLayout(this.prefs.prefs().mprLayout));
  readonly areas = computed(() => templateAreas(this.layout()));
  readonly shown = computed<ReadonlySet<PaneId>>(() => shownPanes(this.layout()));
  readonly qualities: readonly { id: VrQuality; key: TranslationKey }[] = [
    { id: 'standard', key: 'mpr.vqStandard' }, { id: 'high', key: 'mpr.vqHigh' }, { id: 'ultra', key: 'mpr.vqUltra' },
  ];
  readonly quality = computed<VrQuality>(() => { const q = this.prefs.prefs().vrQuality; return isVrQuality(q) ? q : DEFAULT_VR_QUALITY; });
  readonly presets = computed(() => presetsFor(this.series().modality));
  readonly presetLabel = computed(() => {
    const p = this.presets().find((x) => x.id === this.preset()) ?? this.presets()[0];
    return p ? this.i18n.t(p.labelKey) : '';
  });
  readonly windows = computed(() => this.prefs.prefs().wl.filter((w) => w.modality === this.series().modality || w.modality === '*'));
  readonly windowGroups = computed(() => {
    const s = this.series();
    const part = s.images[0]?.meta;
    return groupWindows(this.windows(), bodyRegions(this.study(), s.description, part ? str(part, Tag.BodyPartExamined) : ''));
  });
  /** Chosen window: '' the one the series opened with, a preset id, or 'custom' after a drag. */
  readonly windowId = signal('');
  /** Window on the planes now; null until they are up. */
  readonly level = signal<{ center: number; width: number } | null>(null);
  readonly windowName = computed(() => {
    const id = this.windowId();
    if (!id) return this.i18n.t('mpr.opening');
    return this.windows().find((w) => w.id === id)?.name ?? this.i18n.t('mpr.wlCustom');
  });
  readonly inverted = signal(false);
  readonly tools = MPR_TOOLS;
  readonly tool = signal<MprTool>('crosshairs');

  // Fusion
  readonly colormaps = FUSION_COLORMAPS;
  readonly fusion = signal<'off' | 'loading' | 'ready' | 'error'>('off');
  readonly fusionProgress = signal(0);
  readonly fusionError = signal('');
  readonly overlaySeries = signal<ViewSeries | null>(null);
  readonly colormap = signal(DEFAULT_FUSION_COLORMAP);
  readonly opacity = signal(DEFAULT_FUSION_OPACITY);
  private readonly overlayWindow = signal<{ center: number; width: number; min: number; max: number } | null>(null);
  /** Window sliders of the overlay: bounded by its voxel values. Null until they have arrived. */
  readonly petWindow = computed(() => {
    const w = this.overlayWindow();
    return w ? { ...w, step: Math.max((w.max - w.min) / 200, 1e-6) } : null;
  });

  private controller: MprController | null = null;
  private sizeObserver: ResizeObserver | null = null;
  private sizeFrame = 0;
  private sizeTimer = 0;
  private layers: { layer: MaskLayer; el: HTMLElement; off: () => void }[] = [];

  constructor() {
    effect(() => { this.ai.style(); this.ai.findings(); this.redrawMasks(); });
    afterNextRender(() => void this.start());
  }

  private async start(): Promise<void> {
    const host = this.paneEls().nativeElement.parentElement?.parentElement;
    const panes = new Map<MprPlane, HTMLElement>();
    host?.querySelectorAll<HTMLElement>('.cs[data-plane]').forEach((el) => panes.set(el.dataset['plane'] as MprPlane, el));
    if (panes.size !== 3) { this.fail(this.i18n.t('mpr.errViews')); return; }
    const c = new MprController({ axial: panes.get('axial') as HTMLElement, coronal: panes.get('coronal') as HTMLElement, sagittal: panes.get('sagittal') as HTMLElement, volume: this.volEl().nativeElement });
    this.controller = c;
    c.onWindow = (range) => this.dragged(range);
    c.onGraphicsLost = () => this.state.set('lost');
    if (host) this.watchSize(host);
    this.preset.set(this.presets()[0]?.id ?? '');
    try {
      await c.start(this.series(), (done, total) => this.progress.set(total ? Math.round((done / total) * 100) : 0), (n) => this.missing.set(n));
      if (this.state() !== 'lost') this.state.set('ready');
      this.showLevel(c.openingWindow());
      c.setTool(this.tool());
      c.setVolumeQuality(this.quality());
      this.attachMasks(panes);
      if (this.fuse() && this.overlays().length) await this.enableFusion(this.overlays()[0]);
    } catch (e) {
      this.fail(this.reason(e, 'mpr.errVolume'));
    }
  }

  /**
   * The views follow the size of the grid: a new layout, a resized window or a hidden side panel all change it.
   * Cornerstone does not notice by itself, so without this the pictures stay at the old size and are stretched.
   */
  private watchSize(grid: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.sizeObserver = new ResizeObserver(() => this.refit(0));
    this.sizeObserver.observe(grid);
    for (const pane of Array.from(grid.querySelectorAll('.pane'))) this.sizeObserver.observe(pane);
  }

  /** Resizes the views, trying again shortly while Cornerstone has not taken the new size. */
  private refit(attempt: number): void {
    window.clearTimeout(this.sizeTimer);
    cancelAnimationFrame(this.sizeFrame);
    this.sizeFrame = requestAnimationFrame(() => {
      if (this.controller?.resize() !== false || attempt >= MAX_REFIT_TRIES) return;
      this.sizeTimer = window.setTimeout(() => this.refit(attempt + 1), 60);
    });
  }

  /** Text for a failure: our own translated errors say what went wrong; anything else is logged and gets the generic message. */
  private reason(e: unknown, fallback: TranslationKey): string {
    if (!(e instanceof I18nError)) console.warn('MPR:', e);
    return this.i18n.errorText(e, fallback);
  }

  /** A label that is either a dictionary key or literal text (a thickness such as "5 mm"). */
  labelOf(label: string): string {
    return label in EN ? this.i18n.t(label as TranslationKey) : label;
  }

  private fail(message: string): void {
    this.error.set(message);
    this.state.set('error');
  }

  /** One AI mask layer per plane, repainted whenever the plane's camera or slice changes. */
  private attachMasks(panes: Map<MprPlane, HTMLElement>): void {
    const c = this.controller;
    if (!c) return;
    for (const [plane, el] of panes) {
      const layer = new MaskLayer(el, (): MaskSource => ({
        viewport: (c.planeViewport(plane) as unknown as PlaneViewport | undefined) ?? null,
        mask: this.ai.maskFor(this.series()),
        style: this.ai.style(),
      }));
      const redraw = () => layer.redraw();
      const events = [Enums.Events.CAMERA_MODIFIED, Enums.Events.IMAGE_RENDERED];
      events.forEach((n) => el.addEventListener(n, redraw));
      this.layers.push({ layer, el, off: () => events.forEach((n) => el.removeEventListener(n, redraw)) });
      layer.redraw();
    }
  }

  private redrawMasks(): void {
    for (const l of this.layers) l.layer.redraw();
  }

  setSlab(mm: number): void {
    // A 3 mm slab is chosen to take the grain out of thin or sharp-kernel slices, which only the average does.
    if (mm === 3 && this.slab() !== 3) this.blend.set('avg');
    this.slab.set(mm);
    this.controller?.setSlab(mm, this.blend());
  }

  setBlend(b: MprBlend): void {
    this.blend.set(b);
    this.controller?.setSlab(this.slab(), b);
  }

  setPreset(e: Event): void {
    const id = (e.target as HTMLSelectElement).value;
    if (!this.presets().some((p) => p.id === id)) return;
    this.preset.set(id);
    this.controller?.setPreset(id);
  }

  toggleCrop(): void {
    const on = !this.crop();
    this.controller?.setCrop(on);
    this.crop.set(this.controller?.cropping ?? false);
  }

  setView(id: string): void {
    if (isVrViewId(id)) this.controller?.setView(id);
  }

  async captureVolume(): Promise<void> {
    try {
      const blob = await this.controller?.captureVolume();
      if (!blob) { await this.messages.alert(this.i18n.t('mpr.captureFail')); return; }
      const exam = this.series().number;
      await this.bridge.saveFile(`3D-${String(exam).replace(/[^\w.-]/g, '_')}-${Date.now()}.png`, blob, [{ name: 'PNG image', extensions: ['png'] }]);
    } catch {
      await this.messages.alert(this.i18n.t('mpr.captureFail'));
    }
  }

  setLayout(e: Event): void {
    const id = (e.target as HTMLSelectElement).value;
    if (isMprLayout(id)) this.prefs.patch({ mprLayout: id });
  }

  setQuality(e: Event): void {
    const q = (e.target as HTMLSelectElement).value;
    if (!isVrQuality(q)) return;
    this.prefs.patch({ vrQuality: q });
    this.controller?.setVolumeQuality(q);
  }

  setWindow(e: Event): void {
    const select = e.target as HTMLSelectElement;
    this.chooseWindow(select.value);
    // A list that keeps the focus would change the window again on the next key typed.
    select.blur();
  }

  /** '' puts back the window the series opened with; anything else must be one of the series' presets. */
  chooseWindow(id: string): void {
    const c = this.controller;
    if (!c || this.state() !== 'ready') return;
    if (!id) {
      this.showLevel(c.resetWindow());
    } else {
      const w = this.windows().find((x) => x.id === id);
      if (!w) return;
      c.setWindow(w.center, w.width);
      this.level.set({ center: w.center, width: w.width });
    }
    this.windowId.set(id);
  }

  private showLevel(range: Range | null): void {
    if (range) this.level.set(rangeToWindow(range));
  }

  /** A window reported by the planes: it is the reader's own only when it differs from the one already shown. */
  private dragged(range: Range): void {
    const next = rangeToWindow(range);
    const now = this.level();
    if (now && Math.abs(now.center - next.center) < 1 && Math.abs(now.width - next.width) < 1) return;
    this.windowId.set('custom');
    this.level.set(next);
  }

  /** "3 · " before the name of the third preset: the number that picks it from the keyboard (same order as the menu). */
  keyOf(id: string): string {
    const n = this.windows().findIndex((w) => w.id === id) + 1;
    return n >= 1 && n <= 9 ? `${n} · ` : '';
  }

  toolName(id: string): string {
    return toolLabel(this.i18n.t, id);
  }

  toggleInvert(): void {
    const on = !this.inverted();
    this.inverted.set(on);
    this.controller?.setInvert(on);
  }

  chooseTool(tool: MprTool): void {
    this.tool.set(tool);
    if (this.state() === 'ready') this.controller?.setTool(tool);
  }

  clearMeasurements(): void {
    this.controller?.removeMeasurements();
  }

  /**
   * A command of the viewer's menus or toolbox while the reformatted views cover the stacks. True when it was for
   * these views, so that the hidden stacks are not changed behind the reader's back.
   */
  handleCommand(cmd: string, arg?: string | number | boolean): boolean {
    switch (cmd) {
      case 'wl.preset': this.chooseWindow(String(arg)); return true;
      case 'wl.reset': case 'auto-wl': this.chooseWindow(''); return true;
      case 'invert': this.toggleInvert(); return true;
      case 'reset': this.reset(); return true;
      case 'edit.delete-annotations': this.controller?.removeMeasurements(true); return true;
      case 'edit.clear-annotations': this.clearMeasurements(); return true;
      case 'tool': {
        const tool = mprToolFor(String(arg));
        if (tool) this.chooseTool(tool);
        return false; // the stack takes the same tool, ready for when these views close
      }
      default: return false;
    }
  }

  @HostListener('window:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    const t = ev.target as HTMLElement | null;
    if (ev.ctrlKey || ev.metaKey || ev.altKey || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT'))) return;
    if (this.state() !== 'ready' || document.querySelector('.cdk-dialog-container, .cdk-overlay-pane .frame')) return;
    const key = ev.key.toUpperCase();
    const tool = MPR_TOOLS.find((d) => d.key === key);
    if (tool) this.chooseTool(tool.id);
    else if (key === 'I') this.toggleInvert();
    else if (key === 'DELETE') this.controller?.removeMeasurements(true);
    else if (key === '0') this.chooseWindow('');
    else if (/^[1-9]$/.test(key)) {
      const preset = this.windows()[Number(key) - 1];
      if (!preset) return;
      this.chooseWindow(preset.id);
    } else return;
    ev.preventDefault();
  }

  reset(): void {
    this.slab.set(1);
    this.controller?.reset();
    this.windowId.set('');
    this.showLevel(this.controller?.openingWindow() ?? null);
    this.inverted.set(false);
    this.crop.set(false);
    this.syncOverlayWindow();
  }

  // ── Fusion ────────────────────────────────────────────────────────────────
  toggleFusion(): void {
    if (this.fusion() !== 'off') { this.disableFusion(); return; }
    const first = this.overlays()[0];
    if (first && this.state() === 'ready') void this.enableFusion(first);
  }

  chooseOverlay(e: Event): void {
    const o = this.overlays().find((x) => x.key === (e.target as HTMLSelectElement).value);
    if (o && o.key !== this.overlaySeries()?.key) void this.enableFusion(o);
  }

  /** Loads `overlay` over the planes, after checking that the two series can be fused and fit in memory. */
  private async enableFusion(overlay: ViewSeries): Promise<void> {
    const c = this.controller;
    if (!c) return;
    this.overlaySeries.set(overlay);
    this.overlayWindow.set(null);
    this.fusionError.set('');
    const check = checkFusion(this.series(), overlay, this.i18n.t);
    if (!check.ok) { this.failFusion(check.message); return; }
    if (check.sizeMb > FUSION_CONFIRM_MB && !(await this.messages.confirm(this.i18n.t('fusion.confirm', { mb: check.sizeMb }), this.i18n.t('fusion.confirmTitle'), this.i18n.t('fusion.continue')))) {
      this.disableFusion();
      return;
    }
    this.fusion.set('loading');
    this.fusionProgress.set(0);
    try {
      await c.addOverlay(
        overlay,
        { colormap: this.colormap(), opacity: this.opacity() },
        (done, total) => {
          this.fusionProgress.set(total ? Math.round((done / total) * 100) : 0);
          if (total && done >= total && this.fusion() === 'loading') this.fusion.set('ready');
        },
        (r) => this.overlayReady(r),
      );
    } catch (e) {
      this.failFusion(this.reason(e, 'fusion.setupFail'));
    }
  }

  private overlayReady(r: OverlayReady): void {
    this.overlayWindow.set({ ...rangeToWindow(r.range), min: r.data.lower, max: r.data.upper });
    this.fusionProgress.set(100);
    this.fusion.set('ready');
  }

  private failFusion(message: string): void {
    this.controller?.removeOverlay();
    this.fusionError.set(message);
    this.overlayWindow.set(null);
    this.fusion.set('error');
  }

  private disableFusion(): void {
    this.controller?.removeOverlay();
    this.overlaySeries.set(null);
    this.overlayWindow.set(null);
    this.fusionError.set('');
    this.fusion.set('off');
  }

  setOpacity(e: Event): void {
    const v = Number((e.target as HTMLInputElement).value) / 100;
    if (!Number.isFinite(v)) return;
    this.opacity.set(Math.min(1, Math.max(0, v)));
    this.controller?.setOverlayStyle({ opacity: this.opacity() });
  }

  setColormap(e: Event): void {
    const id = (e.target as HTMLSelectElement).value;
    if (!FUSION_COLORMAPS.some((c) => c.id === id)) return;
    this.colormap.set(id);
    this.controller?.setOverlayStyle({ colormap: id });
  }

  setOverlayLevel(e: Event): void {
    const w = this.overlayWindow();
    const v = Number((e.target as HTMLInputElement).value);
    if (w && Number.isFinite(v)) this.applyOverlayWindow({ ...w, center: v });
  }

  setOverlayWidth(e: Event): void {
    const w = this.overlayWindow();
    const v = Number((e.target as HTMLInputElement).value);
    if (w && Number.isFinite(v) && v > 0) this.applyOverlayWindow({ ...w, width: v });
  }

  private applyOverlayWindow(w: { center: number; width: number; min: number; max: number }): void {
    this.overlayWindow.set(w);
    this.controller?.setOverlayWindow(w.center, w.width);
  }

  resetOverlayWindow(): void {
    this.controller?.resetOverlayWindow();
    this.syncOverlayWindow();
  }

  private syncOverlayWindow(): void {
    const r = this.controller?.overlayWindow();
    const w = this.overlayWindow();
    if (r && w) this.overlayWindow.set({ ...w, ...rangeToWindow(r) });
  }

  ngOnDestroy(): void {
    this.sizeObserver?.disconnect();
    cancelAnimationFrame(this.sizeFrame);
    window.clearTimeout(this.sizeTimer);
    for (const l of this.layers) { l.off(); l.layer.dispose(); }
    this.layers = [];
    this.controller?.dispose();
    this.controller = null;
  }
}
