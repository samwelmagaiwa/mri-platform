import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { CdPatient, CdStudy, parseDicomDir } from '../core/dicomdir';
import { formatDicomDate, formatPersonName } from '../core/dicom-json';
import { MessageService } from '../ui/messages.service';

/** "DICOM CD-R Open": reads a DICOMDIR from a CD / USB folder and opens the chosen exams locally. */
@Component({
  selector: 'pp-cdr-tab',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <div class="wrap">
      <div class="bar">
        <label>Path</label>
        <input class="path" readonly [value]="pathLabel()" placeholder="Choose the CD drive or the folder that holds DICOMDIR" aria-label="Folder path" />
        <button type="button" class="pp-btn sm" (click)="browse()" title="Browse for folder">...</button>
        <label>PID</label><input class="pp-input small" [(ngModel)]="pid" (keydown.enter)="search()" aria-label="Filter by patient ID" />
        <label>Name</label><input class="pp-input small" [(ngModel)]="name" (keydown.enter)="search()" aria-label="Filter by patient name" />
        <button type="button" class="pp-btn sm" (click)="search()">Search</button>
        <button type="button" class="pp-btn sm" [disabled]="!patients().length" (click)="selectAll(true)">Select All</button>
        <button type="button" class="pp-btn sm" [disabled]="!patients().length" (click)="selectAll(false)">Deselect All</button>
        <button type="button" class="pp-btn sm primary" [disabled]="!chosen().length || busy()" (click)="openSelected()">Open</button>
      </div>
      <div class="body">
        <div class="plist">
          <div class="gh"><span>PID</span><span>PName</span></div>
          <div class="pbody">
            @for (p of filtered(); track p.id + p.name) {
              <div class="pr" [class.sel]="current() === p" (click)="current.set(p)">
                <span>{{ p.id }}</span><span>{{ pname(p.name) }}</span>
              </div>
            }
          </div>
        </div>
        <div class="studies">
          @if (error()) { <div class="msg err" role="alert">{{ error() }}</div> }
          @else if (busy()) { <div class="msg">Reading the disc…</div> }
          @else if (!patients().length) { <div class="msg">No disc loaded. Click “...” and choose the drive.</div> }
          @for (s of current()?.studies ?? []; track s.uid) {
            <div class="study">
              <label class="srow"><input type="checkbox" [checked]="isOn(s)" (change)="toggle(s)" />
                <strong>{{ date(s.date) }}</strong> {{ s.description || '(no description)' }} <span class="dim">{{ s.accession }}</span></label>
              @for (se of s.series; track se.uid) {
                <div class="serow">{{ se.number }} · {{ se.modality }} · {{ se.description }} <span class="dim">{{ se.images.length }} images</span></div>
              }
            </div>
          }
        </div>
      </div>
    </div>`,
  styles: [`
    :host { flex: 1; display: flex; min-height: 0; }
    .wrap { flex: 1; display: flex; flex-direction: column; margin: 6px; min-height: 0; }
    .bar { display: flex; align-items: center; gap: 6px; padding: 3px 4px; background: #323336; border: 1px solid #1a1a1c; }
    .path { flex: 1; height: 20px; background: var(--pp-bg-input); border: 1px solid #1c1c1e; padding: 0 5px; color: var(--pp-text); }
    .small { width: 110px; height: 20px; }
    .sm { height: 20px; min-height: 20px; padding: 0 10px; font-size: 11px; }
    .body { flex: 1; display: flex; gap: 4px; margin-top: 4px; min-height: 0; }
    .plist { width: 230px; display: flex; flex-direction: column; background: var(--pp-bg-panel); border: 1px solid #1a1a1c; }
    .gh { display: grid; grid-template-columns: 90px 1fr; height: 18px; align-items: center; background: linear-gradient(#242426, #151516); font-size: 11px; }
    .gh span { padding: 0 4px; }
    .pbody { flex: 1; overflow: auto; }
    .pr { display: grid; grid-template-columns: 90px 1fr; height: 19px; align-items: center; font-size: 11px; }
    .pr span { padding: 0 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pr:hover { background: var(--pp-bg-hover); } .pr.sel { background: var(--pp-bg-selected); color: var(--pp-text-dark); }
    .studies { flex: 1; overflow: auto; background: var(--pp-bg-panel); border: 1px solid #1a1a1c; padding: 6px 8px; }
    .msg { color: #e4e5e8; } .err { color: #ffb0ac; }
    .study { margin-bottom: 8px; } .srow { display: flex; gap: 6px; align-items: center; }
    .serow { padding-left: 26px; color: #dcdde0; line-height: 1.5; } .dim { color: var(--pp-text-dim); }
    .ico, label { color: var(--pp-text); }
  `],
})
export class CdrTabComponent {
  private readonly bridge = inject(DesktopBridge);
  private readonly messages = inject(MessageService);

  readonly patients = signal<CdPatient[]>([]);
  readonly current = signal<CdPatient | null>(null);
  readonly pathLabel = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  private readonly picked = signal(new Set<string>());
  private handleId = '';
  pid = '';
  name = '';

  private readonly query = signal({ pid: '', name: '' });
  readonly filtered = computed(() => {
    const q = this.query();
    return this.patients().filter((p) => (!q.pid || p.id.toLowerCase().includes(q.pid)) && (!q.name || formatPersonName(p.name).toLowerCase().includes(q.name)));
  });
  readonly chosen = computed(() => this.patients().flatMap((p) => p.studies).filter((s) => this.picked().has(s.uid)));

  readonly pname = formatPersonName;
  readonly date = formatDicomDate;

  search(): void {
    this.query.set({ pid: this.pid.trim().toLowerCase(), name: this.name.trim().toLowerCase() });
  }

  async browse(): Promise<void> {
    if (!this.bridge.isDesktop) { await this.messages.alert('Opening a DICOM CD needs the desktop app.'); return; }
    const loc = await this.bridge.pickFolder('dicom-cd');
    if (!loc) return;
    this.busy.set(true);
    this.error.set('');
    this.patients.set([]);
    this.current.set(null);
    this.picked.set(new Set());
    try {
      this.handleId = loc.handleId;
      this.pathLabel.set(loc.name);
      const listing = await this.bridge.listFolder(loc.handleId);
      const dir = listing.files
        .filter((f) => /(^|\/)dicomdir$/i.test(f.relPath))
        .sort((a, b) => a.relPath.split('/').length - b.relPath.split('/').length)[0];
      if (!dir) throw new Error('No DICOMDIR was found in this folder. Choose the root of the disc.');
      const bytes = new Uint8Array(await this.bridge.readFile(loc.handleId, dir.relPath));
      const base = dir.relPath.includes('/') ? dir.relPath.slice(0, dir.relPath.lastIndexOf('/')) : '';
      const list = parseDicomDir(bytes, base);
      if (!list.length) throw new Error('The DICOMDIR has no exams.');
      this.patients.set(list);
      this.current.set(list[0]);
      this.selectAll(true);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'The disc could not be read.');
    } finally {
      this.busy.set(false);
    }
  }

  isOn(s: CdStudy): boolean { return this.picked().has(s.uid); }

  toggle(s: CdStudy): void {
    this.picked.update((set) => { const n = new Set(set); n.has(s.uid) ? n.delete(s.uid) : n.add(s.uid); return n; });
  }

  selectAll(on: boolean): void {
    this.picked.set(on ? new Set(this.filtered().flatMap((p) => p.studies.map((s) => s.uid))) : new Set());
  }

  async openSelected(): Promise<void> {
    await this.bridge.openViewer({ studyIds: [], localHandleId: this.handleId, localStudyUids: this.chosen().map((s) => s.uid).slice(0, 4) });
  }
}
