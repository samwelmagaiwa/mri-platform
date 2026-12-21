import {
  ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, computed, effect, inject, input, output, signal, viewChild,
} from '@angular/core';
import { Enums } from '@cornerstonejs/core';
import { IconComponent } from '../../ui/icon.component';
import { PrefsService } from '../../core/prefs.service';
import { ViewSeries } from '../exam.model';
import { AiFindings } from '../ai/ai-findings.service';
import { MaskLayer, MaskSource, PlaneViewport } from '../ai/mask-layer';
import { MPR_PLANES, MprBlend, MprController, MprPlane, PLANE_COLORS, VR_PRESETS } from './mpr-controller';

const SLABS: readonly { mm: number; label: string }[] = [
  { mm: 1, label: 'Thin' }, { mm: 5, label: '5 mm' }, { mm: 10, label: '10 mm' }, { mm: 20, label: '20 mm' }, { mm: 40, label: '40 mm' },
];
const BLENDS: readonly { id: MprBlend; label: string; hint: string }[] = [
  { id: 'avg', label: 'Average', hint: 'Average of the slab' },
  { id: 'mip', label: 'MIP', hint: 'Maximum intensity projection (vessels, nodules, bone)' },
  { id: 'minip', label: 'MinIP', hint: 'Minimum intensity projection (airways, lung)' },
];

/** Full-stage reformatted view: axial / coronal / sagittal planes with linked crosshairs and a 3D volume rendering. */
@Component({
  selector: 'pp-mpr',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="bar">
      <span class="badge"><pp-icon name="mpr" /></span>
      <div class="ttl">
        <strong>MPR · 3D</strong>
        <span class="sub">Se {{ series().number }} {{ series().description }} · {{ series().images.length }} slices</span>
      </div>

      <div class="grp" role="group" aria-label="Slab thickness">
        <span class="gl">Slab</span>
        @for (s of slabs; track s.mm) {
          <button type="button" [class.on]="slab() === s.mm" (click)="setSlab(s.mm)">{{ s.label }}</button>
        }
      </div>
      <div class="grp" role="group" aria-label="Slab mode" [class.dis]="slab() === 1">
        @for (b of blends; track b.id) {
          <button type="button" [class.on]="blend() === b.id" [disabled]="slab() === 1" [title]="b.hint" (click)="setBlend(b.id)">{{ b.label }}</button>
        }
      </div>
      @if (windows().length) {
        <label class="grp sel">
          <span class="gl">W/L</span>
          <select (change)="setWindow($event)" aria-label="Window preset">
            <option value="">Opening</option>
            @for (w of windows(); track w.id) { <option [value]="w.id">{{ w.name }}</option> }
          </select>
        </label>
      }
      <label class="grp sel">
        <span class="gl">3D</span>
        <select (change)="setPreset($event)" aria-label="3D preset">
          @for (p of presets(); track p.id) { <option [value]="p.id" [selected]="p.id === preset()">{{ p.label }}</option> }
        </select>
      </label>

      <span class="grow"></span>
      @if (ai.available()) {
        <button type="button" class="chipbtn" [class.on]="ai.visible()" title="Show or hide the AI findings on the planes" (click)="ai.visible.set(!ai.visible())">
          <pp-icon name="ai" /> AI
        </button>
      }
      <button type="button" class="chipbtn" title="Back to the opening views" (click)="reset()"><pp-icon name="reset" /> Reset</button>
      <button type="button" class="chipbtn exit" title="Back to the stack view (Esc)" (click)="closed.emit()"><pp-icon name="close" /> Close</button>
    </header>

    @if (state() === 'ready' && progress() < 100) {
      <div class="stream" role="status" aria-live="polite">
        <span>Loading slices… {{ progress() }}%</span>
        <div class="track"><div [style.width.%]="progress()"></div></div>
        <span class="dim">The views fill in as slices arrive.</span>
      </div>
    }
    <div class="grid" [class.busy]="state() !== 'ready'">
      @for (p of planes; track p) {
        <div class="pane" [style.--pc]="colors[p]">
          <div class="cs" #pane [attr.data-plane]="p"></div>
          <span class="tag"><i></i>{{ p }}</span>
        </div>
      }
      <div class="pane vol">
        <div class="cs" #vol></div>
        <span class="tag"><i class="v"></i>3D · {{ presetLabel() }}</span>
      </div>

      @if (state() === 'loading') {
        <div class="veil">
          <div class="spin" aria-hidden="true"></div>
          <div>Building the volume… {{ progress() }}%</div>
          <div class="track"><div [style.width.%]="progress()"></div></div>
        </div>
      }
      @if (state() === 'error') {
        <div class="veil err" role="alert"><pp-icon name="warning" /><div>{{ error() }}</div></div>
      }
    </div>

    <footer class="hint">
      <span><b>Left</b> crosshairs</span><span><b>Right</b> window / level</span><span><b>Wheel</b> scroll</span><span><b>Middle</b> pan</span><span><b>Ctrl + left</b> zoom</span>
      <span class="grow"></span><span>Drag a line's centre to move, its end to rotate; 3D: drag to rotate.</span>
    </footer>
  `,
  styles: [`
    :host { position: absolute; inset: 0; z-index: 20; display: flex; flex-direction: column; background: #101012; }
    .bar { display: flex; align-items: center; gap: 10px; padding: 5px 8px; background: linear-gradient(#55565b, #3c3d41); border-bottom: 1px solid #000; flex-wrap: wrap; }
    .badge { display: grid; place-items: center; width: 28px; height: 28px; border-radius: 6px; font-size: 17px; color: #fff; background: linear-gradient(135deg, #3d8fd8, #7a5cff); box-shadow: 0 0 0 1px rgba(255, 255, 255, .15) inset, 0 2px 8px rgba(61, 143, 216, .45); }
    .ttl { display: flex; flex-direction: column; line-height: 1.2; min-width: 0; max-width: 260px; }
    .ttl strong { color: #fff; letter-spacing: .3px; }
    .sub { color: #cfd0d4; font-size: 10.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .grp { display: inline-flex; align-items: stretch; border: 1px solid #000; border-radius: 3px; overflow: hidden; background: #4b4c51; }
    .grp.dis { opacity: .55; }
    .gl { display: grid; place-items: center; padding: 0 7px; background: #2f3033; color: #a9abb0; font-size: 10.5px; text-transform: uppercase; letter-spacing: .4px; }
    .grp button { background: #4b4c51; color: #e1e2e4; border: 0; border-left: 1px solid #1e1e20; padding: 4px 9px; cursor: default; transition: background .12s; }
    .grp button:hover:not(:disabled) { background: #5d5f65; }
    .grp button.on { background: var(--pp-accent); color: #fff; box-shadow: inset 0 -2px 0 var(--pp-accent-light); }
    .grp button:disabled { cursor: not-allowed; }
    .sel select { background: #4b4c51; color: #e1e2e4; border: 0; border-left: 1px solid #1e1e20; padding: 3px 6px; font: inherit; }
    .grow { flex: 1; }
    .chipbtn { display: inline-flex; align-items: center; gap: 5px; padding: 4px 10px; border: 1px solid #1e1e20; border-radius: 3px; background: #5a5c61; color: #e1e2e4; cursor: default; transition: background .12s, box-shadow .12s; }
    .chipbtn:hover { background: #6c6e74; }
    .chipbtn.on { background: linear-gradient(135deg, #3d8fd8, #7a5cff); border-color: #78b6ea; color: #fff; box-shadow: 0 0 8px rgba(102, 176, 240, .4); }
    .chipbtn.exit:hover { background: #d9534f; border-color: #ff8a86; }

    .grid { position: relative; flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 2px; background: #1a1a1c; }
    .grid.busy .pane { opacity: .35; }
    .pane { position: relative; min-width: 0; min-height: 0; background: #000; overflow: hidden; border-top: 2px solid var(--pc, #3d8fd8); transition: opacity .2s; }
    .pane.vol { --pc: #7a5cff; }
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
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  `],
})
export class MprComponent implements OnDestroy {
  readonly series = input.required<ViewSeries>();
  readonly closed = output<void>();

  readonly ai = inject(AiFindings);
  private readonly prefs = inject(PrefsService);

  private readonly paneEls = viewChild.required<ElementRef<HTMLElement>>('pane');
  private readonly volEl = viewChild.required<ElementRef<HTMLElement>>('vol');

  readonly planes = MPR_PLANES;
  readonly colors = PLANE_COLORS;
  readonly slabs = SLABS;
  readonly blends = BLENDS;
  readonly slab = signal(1);
  readonly blend = signal<MprBlend>('mip');
  readonly state = signal<'loading' | 'ready' | 'error'>('loading');
  readonly progress = signal(0);
  readonly error = signal('');
  readonly preset = signal('');
  readonly presets = computed(() => VR_PRESETS.filter((p) => p.modalities.includes(this.series().modality)));
  readonly presetLabel = computed(() => this.presets().find((p) => p.id === this.preset())?.label ?? this.presets()[0]?.label ?? '');
  readonly windows = computed(() => this.prefs.prefs().wl.filter((w) => w.modality === this.series().modality || w.modality === '*'));

  private controller: MprController | null = null;
  private layers: { layer: MaskLayer; el: HTMLElement; off: () => void }[] = [];

  constructor() {
    effect(() => { this.ai.style(); this.ai.findings(); this.redrawMasks(); });
    afterNextRender(() => void this.start());
  }

  private async start(): Promise<void> {
    const host = this.paneEls().nativeElement.parentElement?.parentElement;
    const panes = new Map<MprPlane, HTMLElement>();
    host?.querySelectorAll<HTMLElement>('.cs[data-plane]').forEach((el) => panes.set(el.dataset['plane'] as MprPlane, el));
    if (panes.size !== 3) { this.fail('The views could not be created.'); return; }
    const c = new MprController({ axial: panes.get('axial') as HTMLElement, coronal: panes.get('coronal') as HTMLElement, sagittal: panes.get('sagittal') as HTMLElement, volume: this.volEl().nativeElement });
    this.controller = c;
    this.preset.set(this.presets()[0]?.id ?? '');
    try {
      await c.start(this.series(), (done, total) => this.progress.set(total ? Math.round((done / total) * 100) : 0));
      this.state.set('ready');
      this.attachMasks(panes);
    } catch (e) {
      this.fail(e instanceof Error && e.message ? e.message : 'The volume could not be built.');
    }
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

  setWindow(e: Event): void {
    const w = this.windows().find((x) => x.id === (e.target as HTMLSelectElement).value);
    if (w) this.controller?.setWindow(w.center, w.width);
    else this.controller?.reset();
  }

  reset(): void {
    this.slab.set(1);
    this.controller?.reset();
  }

  ngOnDestroy(): void {
    for (const l of this.layers) { l.off(); l.layer.dispose(); }
    this.layers = [];
    this.controller?.dispose();
    this.controller = null;
  }
}
