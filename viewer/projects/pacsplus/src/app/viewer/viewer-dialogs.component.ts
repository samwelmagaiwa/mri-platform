import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { IconComponent } from '../ui/icon.component';
import { PrefsService } from '../core/prefs.service';
import { DEFAULT_TOOLBAR } from '../core/prefs.defaults';
import { HangingPreset, HangingRow, LutPreset, Macro, SharpenPreset, WlPreset } from '../core/prefs.model';
import { MODALITIES } from '../worklist/exam.model';
import { TOOL_BY_ID, TOOLS } from './tools';
import { TAG_NAMES } from './dicom-tags';
import { ViewImage } from './exam.model';
import { clampLayout } from './layout';

const uid = () => (crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : String(Math.random()).slice(2, 10));
const num = (v: unknown, fallback: number) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

const TABLE_STYLES = `
  .tbl { width: 100%; border-collapse: collapse; } .tbl th { background: #151516; font-weight: 400; padding: 2px 6px; text-align: left; border-right: 1px solid #3a3b3e; }
  .tbl td { padding: 1px 3px; } .tbl tr.sel td { background: var(--pp-bg-selected); } .tbl .pp-input, .tbl .pp-select { width: 100%; height: 20px; }
  .box { background: var(--pp-bg-panel); border: 1px solid #1a1a1c; max-height: 300px; overflow: auto; margin-bottom: 8px; }
  .row { display: flex; gap: 6px; align-items: center; } .row .grow { flex: 1; } .hint { color: var(--pp-text-dim); max-width: 520px; margin: 6px 0 0; }
`;

// ── W/L, LUT and sharpen presets ─────────────────────────────────────────────
@Component({
  selector: 'pp-preset-editor-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="title()" (closed)="ref.close()">
      <div class="box" style="min-width: 560px">
        @switch (kind) {
          @case ('wl') {
            <table class="tbl"><thead><tr><th>Name</th><th style="width:70px">Modality</th><th style="width:80px">Center</th><th style="width:80px">Width</th></tr></thead>
              <tbody>@for (p of wl(); track p.id; let i = $index) {
                <tr [class.sel]="sel() === i" (click)="sel.set(i)">
                  <td><input class="pp-input" [(ngModel)]="p.name" maxlength="40" aria-label="Name" /></td>
                  <td><select class="pp-select" [(ngModel)]="p.modality"><option value="*">Any</option>@for (m of modalities; track m) { <option [value]="m">{{ m }}</option> }</select></td>
                  <td><input class="pp-input" type="number" [(ngModel)]="p.center" aria-label="Center" /></td>
                  <td><input class="pp-input" type="number" min="1" [(ngModel)]="p.width" aria-label="Width" /></td>
                </tr>}</tbody></table>
          }
          @case ('lut') {
            <table class="tbl"><thead><tr><th>Name</th><th style="width:140px">Color map</th><th style="width:70px">Inverse</th></tr></thead>
              <tbody>@for (p of lut(); track p.id; let i = $index) {
                <tr [class.sel]="sel() === i" (click)="sel.set(i)">
                  <td><input class="pp-input" [(ngModel)]="p.name" maxlength="40" aria-label="Name" /></td>
                  <td><select class="pp-select" [(ngModel)]="p.colormap">@for (c of colormaps; track c.v) { <option [value]="c.v">{{ c.l }}</option> }</select></td>
                  <td><input type="checkbox" [(ngModel)]="p.invert" aria-label="Inverse" /></td>
                </tr>}</tbody></table>
          }
          @default {
            <table class="tbl"><thead><tr><th>Name</th><th style="width:140px">Strength (0–100 %)</th></tr></thead>
              <tbody>@for (p of sharpen(); track p.id; let i = $index) {
                <tr [class.sel]="sel() === i" (click)="sel.set(i)">
                  <td><input class="pp-input" [(ngModel)]="p.name" maxlength="40" aria-label="Name" /></td>
                  <td><input class="pp-input" type="number" min="0" max="100" [ngModel]="percent(p)" (ngModelChange)="setPercent(p, $event)" aria-label="Strength" /></td>
                </tr>}</tbody></table>
          }
        }
      </div>
      <ng-container footer>
        <button type="button" class="pp-btn" (click)="add()">Add</button>
        <button type="button" class="pp-btn" [disabled]="sel() < 0" (click)="remove()">Delete</button>
        <span style="flex:1"></span>
        <button type="button" class="pp-btn" (click)="ref.close()">Cancel</button>
        <button type="button" class="pp-btn primary" (click)="save()">OK</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [TABLE_STYLES],
})
export class PresetEditorDialogComponent {
  readonly kind = inject<'wl' | 'lut' | 'sharpen'>(DIALOG_DATA);
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly prefs = inject(PrefsService);
  readonly modalities = MODALITIES;
  readonly colormaps = [{ v: 'gray', l: 'Grayscale' }, { v: 'hot', l: 'Hot iron' }, { v: 'jet', l: 'Jet' }, { v: 'hsv', l: 'Rainbow (HSV)' }, { v: 'bone', l: 'Bone' }, { v: 'cool', l: 'Cool' }];
  readonly wl = signal<WlPreset[]>(structuredClone(this.prefs.prefs().wl));
  readonly lut = signal<LutPreset[]>(structuredClone(this.prefs.prefs().lut));
  readonly sharpen = signal<SharpenPreset[]>(structuredClone(this.prefs.prefs().sharpen));
  readonly sel = signal(-1);
  readonly title = computed(() => (this.kind === 'wl' ? 'Edit W/L Preset' : this.kind === 'lut' ? 'Edit LUT Preset' : 'Edit Sharpen Preset'));

  percent(p: SharpenPreset): number { return Math.round(p.amount * 100); }
  setPercent(p: SharpenPreset, v: number): void { p.amount = Math.min(1, Math.max(0, num(v, 0) / 100)); }

  add(): void {
    if (this.kind === 'wl') this.wl.update((a) => [...a, { id: `wl-${uid()}`, name: 'New preset', modality: '*', center: 40, width: 400 }]);
    else if (this.kind === 'lut') this.lut.update((a) => [...a, { id: `lut-${uid()}`, name: 'New LUT', colormap: 'gray', invert: false }]);
    else this.sharpen.update((a) => [...a, { id: `sh-${uid()}`, name: 'New sharpen', amount: 0.5 }]);
    this.sel.set(-1);
  }

  remove(): void {
    const i = this.sel();
    const drop = <T>(a: T[]) => a.filter((_, k) => k !== i);
    if (this.kind === 'wl') this.wl.update(drop); else if (this.kind === 'lut') this.lut.update(drop); else this.sharpen.update(drop);
    this.sel.set(-1);
  }

  save(): void {
    const clean = <T extends { name: string }>(a: T[]) => a.map((x) => ({ ...x, name: x.name.trim().slice(0, 40) })).filter((x) => x.name);
    if (this.kind === 'wl') this.prefs.patch({ wl: clean(this.wl()).map((p) => ({ ...p, center: num(p.center, 0), width: Math.max(1, num(p.width, 1)) })) });
    else if (this.kind === 'lut') this.prefs.patch({ lut: clean(this.lut()) });
    else this.prefs.patch({ sharpen: clean(this.sharpen()).map((p) => ({ ...p, amount: Math.min(1, Math.max(0, p.amount)) })) });
    this.ref.close();
  }
}

// ── Hanging protocols ────────────────────────────────────────────────────────
@Component({
  selector: 'pp-hanging-editor-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame title="Edit Hanging Preset" (closed)="ref.close()">
      <div class="row" style="margin-bottom:8px">
        <label for="hm">Modality</label>
        <select id="hm" class="pp-select" [ngModel]="modality()" (ngModelChange)="modality.set($event); sel.set(-1)">
          @for (m of modalitiesWithAny; track m) { <option [value]="m">{{ m === '*' ? 'Any' : m }}</option> }
        </select>
      </div>
      <div class="box" style="min-width: 560px">
        <table class="tbl"><thead><tr><th style="width:40px">No</th><th>Series Layout</th><th>Image Layout</th></tr></thead>
          <tbody>@for (r of rows(); track $index; let i = $index) {
            <tr [class.sel]="sel() === i" (click)="sel.set(i)">
              <td>{{ i + 1 }}</td>
              <td>{{ r.seriesRows }} × {{ r.seriesCols }}</td><td>{{ r.imageRows }} × {{ r.imageCols }}</td>
            </tr>}</tbody></table>
      </div>
      <div class="row">
        <button type="button" class="pp-btn" [disabled]="sel() < 1" (click)="move(-1)">Up</button>
        <button type="button" class="pp-btn" [disabled]="sel() < 0 || sel() >= rows().length - 1" (click)="move(1)">Down</button>
        <span class="grow"></span>
        <label>Series</label><input class="pp-input n" type="number" min="1" max="6" [(ngModel)]="draft.seriesRows" aria-label="Series rows" /> ×
        <input class="pp-input n" type="number" min="1" max="6" [(ngModel)]="draft.seriesCols" aria-label="Series columns" />
        <label>Image</label><input class="pp-input n" type="number" min="1" max="6" [(ngModel)]="draft.imageRows" aria-label="Image rows" /> ×
        <input class="pp-input n" type="number" min="1" max="6" [(ngModel)]="draft.imageCols" aria-label="Image columns" />
      </div>
      <p class="hint">The first row is applied when an exam of this modality opens. Page Up / Page Down in the viewer cycle through the rows. At most 36 images are shown at once.</p>
      <ng-container footer>
        <button type="button" class="pp-btn" [disabled]="sel() < 0" (click)="remove()">Delete</button>
        <button type="button" class="pp-btn" [disabled]="sel() < 0" (click)="update()">Update</button>
        <button type="button" class="pp-btn" (click)="add()">Add</button>
        <span style="flex:1"></span>
        <button type="button" class="pp-btn" (click)="ref.close()">Cancel</button>
        <button type="button" class="pp-btn primary" (click)="save()">OK</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [TABLE_STYLES, `.n { width: 46px; }`],
})
export class HangingEditorDialogComponent {
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly prefs = inject(PrefsService);
  readonly modalitiesWithAny = ['*', ...MODALITIES];
  private readonly all = signal<HangingPreset[]>(structuredClone(this.prefs.prefs().hanging));
  readonly modality = signal('MR');
  readonly sel = signal(-1);
  draft: HangingRow = { seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 };
  readonly rows = computed(() => this.all().find((h) => h.modality === this.modality())?.rows ?? []);

  private mutate(fn: (rows: HangingRow[]) => HangingRow[]): void {
    const m = this.modality();
    this.all.update((a) => {
      const has = a.some((h) => h.modality === m);
      const next = (has ? a : [...a, { modality: m, rows: [] }]).map((h) => (h.modality === m ? { ...h, rows: fn([...h.rows]) } : h));
      return next.filter((h) => h.rows.length);
    });
  }

  private clean(): HangingRow {
    const c = clampLayout({ seriesRows: num(this.draft.seriesRows, 1), seriesCols: num(this.draft.seriesCols, 1), imageRows: num(this.draft.imageRows, 1), imageCols: num(this.draft.imageCols, 1) });
    this.draft = { ...c };
    return c;
  }

  add(): void { const r = this.clean(); this.mutate((rows) => [...rows, r]); }
  update(): void { const r = this.clean(); const i = this.sel(); this.mutate((rows) => rows.map((x, k) => (k === i ? r : x))); }
  remove(): void { const i = this.sel(); this.mutate((rows) => rows.filter((_, k) => k !== i)); this.sel.set(-1); }
  move(d: number): void {
    const i = this.sel();
    this.mutate((rows) => { const j = i + d; [rows[i], rows[j]] = [rows[j], rows[i]]; return rows; });
    this.sel.set(i + d);
  }
  save(): void { this.prefs.patch({ hanging: this.all() }); this.ref.close(); }
}

// ── Macros ───────────────────────────────────────────────────────────────────
export interface MacroDialogData {
  recording: boolean;
  startRecording: () => void;
  stopRecording: () => Macro['steps'];
  run: (m: Macro) => void;
}

@Component({
  selector: 'pp-macro-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame title="Macro" (closed)="ref.close()">
      <div class="box" style="min-width: 480px; min-height: 120px">
        <table class="tbl"><thead><tr><th>Name</th><th style="width:60px">Steps</th></tr></thead>
          <tbody>@for (m of macros(); track m.id; let i = $index) {
            <tr [class.sel]="sel() === i" (click)="sel.set(i)" (dblclick)="run()">
              <td><input class="pp-input" [(ngModel)]="m.name" maxlength="40" aria-label="Macro name" /></td><td>{{ m.steps.length }}</td></tr>}</tbody></table>
        @if (!macros().length) { <p class="hint" style="padding:8px">No macros yet. Choose “Record Macro”, work in the viewer, then stop recording from the Macro menu.</p> }
      </div>
      <ng-container footer>
        <button type="button" class="pp-btn" [disabled]="sel() < 0" (click)="run()">Run</button>
        <button type="button" class="pp-btn" [disabled]="sel() < 0" (click)="remove()">Delete</button>
        <span style="flex:1"></span>
        <button type="button" class="pp-btn" (click)="ref.close()">Cancel</button>
        <button type="button" class="pp-btn primary" (click)="save()">OK</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [TABLE_STYLES],
})
export class MacroDialogComponent {
  readonly data = inject<MacroDialogData>(DIALOG_DATA);
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly prefs = inject(PrefsService);
  readonly macros = signal<Macro[]>(structuredClone(this.prefs.prefs().macros));
  readonly sel = signal(-1);
  remove(): void { const i = this.sel(); this.macros.update((a) => a.filter((_, k) => k !== i)); this.sel.set(-1); }
  run(): void { const m = this.macros()[this.sel()]; if (m) { this.ref.close(); this.data.run(m); } }
  save(): void {
    this.prefs.patch({ macros: this.macros().map((m) => ({ ...m, name: m.name.trim().slice(0, 40) || 'Macro' })) });
    this.ref.close();
  }
}

// ── Toolbar configuration ────────────────────────────────────────────────────
@Component({
  selector: 'pp-toolbar-config-dialog',
  standalone: true,
  imports: [DialogFrameComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame title="Toolbar Configuration" (closed)="ref.close()">
      <div class="two">
        <div>
          <div class="cap">Available tools</div>
          <div class="box lst" role="listbox" aria-label="Available tools">
            @for (t of available(); track t.id) {
              <div class="item" role="option" [class.sel]="left() === t.id" [attr.aria-selected]="left() === t.id" (click)="left.set(t.id)" (dblclick)="add()"><pp-icon [name]="t.icon" /> {{ t.label }}</div>
            }
          </div>
        </div>
        <div class="mid">
          <button type="button" class="pp-btn" [disabled]="!left()" (click)="add()">Add »</button>
          <button type="button" class="pp-btn" [disabled]="!right()" (click)="remove()">« Remove</button>
          <button type="button" class="pp-btn" [disabled]="!right()" (click)="move(-1)">Up</button>
          <button type="button" class="pp-btn" [disabled]="!right()" (click)="move(1)">Down</button>
        </div>
        <div>
          <div class="cap">Toolbox</div>
          <div class="box lst" role="listbox" aria-label="Toolbox">
            @for (t of shown(); track t.id) {
              <div class="item" role="option" [class.sel]="right() === t.id" [attr.aria-selected]="right() === t.id" (click)="right.set(t.id)"><pp-icon [name]="t.icon" /> {{ t.label }}</div>
            }
          </div>
        </div>
      </div>
      <ng-container footer>
        <button type="button" class="pp-btn" (click)="defaults()">Defaults</button>
        <span style="flex:1"></span>
        <button type="button" class="pp-btn" (click)="ref.close()">Cancel</button>
        <button type="button" class="pp-btn primary" (click)="save()">OK</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [TABLE_STYLES, `.two { display: grid; grid-template-columns: 240px 90px 240px; gap: 8px; } .mid { display: flex; flex-direction: column; gap: 6px; justify-content: center; }
    .lst { height: 320px; max-height: 320px; } .item { padding: 2px 6px; display: flex; gap: 6px; align-items: center; } .item:hover { background: var(--pp-bg-hover); } .item.sel { background: var(--pp-bg-selected); color: var(--pp-text-dark); } .cap { margin-bottom: 3px; }`],
})
export class ToolbarConfigDialogComponent {
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly prefs = inject(PrefsService);
  readonly ids = signal<string[]>([...this.prefs.prefs().toolbar]);
  readonly left = signal('');
  readonly right = signal('');
  readonly shown = computed(() => this.ids().map((id) => TOOL_BY_ID.get(id)).filter((t): t is NonNullable<typeof t> => !!t));
  readonly available = computed(() => TOOLS.filter((t) => !this.ids().includes(t.id)));
  add(): void { const id = this.left(); if (id) { this.ids.update((a) => [...a, id]); this.left.set(''); } }
  remove(): void { const id = this.right(); this.ids.update((a) => a.filter((x) => x !== id)); this.right.set(''); }
  move(d: number): void {
    const a = [...this.ids()];
    const i = a.indexOf(this.right());
    const j = i + d;
    if (i < 0 || j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    this.ids.set(a);
  }
  defaults(): void { this.ids.set([...DEFAULT_TOOLBAR]); }
  save(): void { this.prefs.patch({ toolbar: this.ids() }); this.ref.close(); }
}

// ── DICOM header ─────────────────────────────────────────────────────────────
@Component({
  selector: 'pp-dicom-header-dialog',
  standalone: true,
  imports: [DialogFrameComponent, FormsModule],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame title="DICOM Header" (closed)="ref.close()">
      <input class="pp-input find" placeholder="Filter by tag or name" [(ngModel)]="filter" aria-label="Filter tags" />
      <div class="box" style="width: 700px; height: 420px; max-height: 60vh">
        @if (!rows().length) { <p class="hint" style="padding:8px">The header is available for images from the PACS server.</p> }
        <table class="tbl"><thead><tr><th style="width:90px">Tag</th><th style="width:230px">Name</th><th style="width:40px">VR</th><th>Value</th></tr></thead>
          <tbody>@for (r of visible(); track r.tag) { <tr><td>{{ r.tag }}</td><td>{{ r.name }}</td><td>{{ r.vr }}</td><td class="val">{{ r.value }}</td></tr> }</tbody></table>
      </div>
      <ng-container footer><span style="flex:1"></span><button type="button" class="pp-btn primary" (click)="ref.close()">Close</button></ng-container>
    </pp-dialog-frame>`,
  styles: [TABLE_STYLES, `.find { width: 100%; margin-bottom: 6px; } .val { word-break: break-all; user-select: text; } .tbl td { padding: 1px 6px; vertical-align: top; }`],
})
export class DicomHeaderDialogComponent {
  readonly image = inject<ViewImage | null>(DIALOG_DATA);
  readonly ref = inject<DialogRef<void>>(DialogRef);
  filter = '';
  readonly rows = computed(() => Object.entries(this.image?.meta ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([tag, el]) => {
    const vals = (el?.Value ?? []) as unknown[];
    const text = el?.vr === 'PN' ? vals.map((v) => (typeof v === 'object' && v ? (v as { Alphabetic?: string }).Alphabetic ?? '' : String(v))).join('\\') : vals.map((v) => (typeof v === 'object' ? JSON.stringify(v) : String(v))).join('\\');
    return { tag: `(${tag.slice(0, 4)},${tag.slice(4)})`, name: TAG_NAMES[tag.toUpperCase()] ?? '', vr: el?.vr ?? '', value: el?.vr === 'SQ' ? `Sequence (${vals.length} item${vals.length === 1 ? '' : 's'})` : (el as { BulkDataURI?: string } | undefined)?.BulkDataURI ? '(bulk data)' : text.slice(0, 400) };
  }));
  visible(): { tag: string; name: string; vr: string; value: string }[] {
    const f = this.filter.trim().toLowerCase();
    return f ? this.rows().filter((r) => r.tag.toLowerCase().includes(f) || r.name.toLowerCase().includes(f) || r.value.toLowerCase().includes(f)) : this.rows();
  }
}

// ── Real size display setting ────────────────────────────────────────────────
@Component({
  selector: 'pp-real-size-dialog',
  standalone: true,
  imports: [DialogFrameComponent, FormsModule],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame title="Real Size Display Setting" (closed)="ref.close()">
      <p class="hint" style="margin-top:0">Hold a ruler against the screen and measure the bar below, then enter its real length. Real Size mode uses this to show images 1:1 in millimetres.</p>
      <div class="bar" [style.width.px]="barPx"></div>
      <div class="row" style="margin-top:10px">
        <label for="len">Measured length (mm)</label>
        <input id="len" class="pp-input" style="width:90px" type="number" min="20" max="1000" step="0.5" [(ngModel)]="length" />
        <span class="grow"></span>
        <span class="hint" style="margin:0">{{ pitch() ? 'Pixel size ' + pitch()!.toFixed(4) + ' mm' : '' }}</span>
      </div>
      <ng-container footer>
        <button type="button" class="pp-btn" (click)="clear()">Clear</button>
        <span style="flex:1"></span>
        <button type="button" class="pp-btn" (click)="ref.close()">Cancel</button>
        <button type="button" class="pp-btn primary" [disabled]="!pitch()" (click)="save()">OK</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [TABLE_STYLES, `.bar { height: 14px; background: #7fbaf0; border: 1px solid #000; }`],
})
export class RealSizeDialogComponent {
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly prefs = inject(PrefsService);
  readonly barPx = 500;
  length: number | null = this.prefs.prefs().realSizePitchMm ? Math.round(this.prefs.prefs().realSizePitchMm! * this.barPx * 2) / 2 : null;
  pitch(): number | null {
    const mm = Number(this.length);
    return Number.isFinite(mm) && mm >= 20 && mm <= 1000 ? mm / this.barPx : null;
  }
  save(): void { const p = this.pitch(); if (p) this.prefs.patch({ realSizePitchMm: p }); this.ref.close(); }
  clear(): void { this.prefs.patch({ realSizePitchMm: null }); this.ref.close(); }
}

// ── Intensity profile ────────────────────────────────────────────────────────
export interface ProfileData {
  values: number[];
  lengthMm: number;
}

@Component({
  selector: 'pp-profile-dialog',
  standalone: true,
  imports: [DialogFrameComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-dialog-frame title="Intensity Profile" (closed)="ref.close()">
      <svg [attr.width]="w" [attr.height]="h" role="img" aria-label="Intensity profile along the drawn line">
        <rect x="0" y="0" [attr.width]="w" [attr.height]="h" fill="#000" />
        <polyline [attr.points]="points" fill="none" stroke="#7fe3a0" stroke-width="1.2" />
        <text x="6" y="14" fill="#ddd" font-size="11">{{ max }}</text>
        <text x="6" [attr.y]="h - 6" fill="#ddd" font-size="11">{{ min }}</text>
        <text [attr.x]="w - 6" [attr.y]="h - 6" fill="#ddd" font-size="11" text-anchor="end">{{ data.lengthMm.toFixed(1) }} mm</text>
      </svg>
      <p class="hint">Samples: {{ data.values.length }} · Min {{ min }} · Max {{ max }} · Mean {{ mean }}</p>
      <ng-container footer>
        <span style="flex:1"></span>
        <button type="button" class="pp-btn primary" (click)="ref.close()">Close</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [TABLE_STYLES],
})
export class ProfileDialogComponent {
  readonly data = inject<ProfileData>(DIALOG_DATA);
  readonly ref = inject<DialogRef<void>>(DialogRef);
  readonly w = 520;
  readonly h = 220;
  private readonly lo = Math.min(...this.data.values);
  private readonly hi = Math.max(...this.data.values);
  readonly min = this.lo.toFixed(0);
  readonly max = this.hi.toFixed(0);
  readonly mean = (this.data.values.reduce((a, b) => a + b, 0) / Math.max(1, this.data.values.length)).toFixed(1);
  readonly points = this.data.values
    .map((v, i) => `${(i / Math.max(1, this.data.values.length - 1)) * (this.w - 2) + 1},${this.h - 4 - ((v - this.lo) / Math.max(1e-9, this.hi - this.lo)) * (this.h - 24)}`)
    .join(' ');
}
