import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DialogRef } from '@angular/cdk/dialog';
import { ScrollingModule } from '@angular/cdk/scrolling';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { DicomUploadService } from '../core/dicom-upload.service';
import { PrefsService } from '../core/prefs.service';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import type { TranslationKey } from '../core/i18n/en';
import { FolderFileInfo, ImportPorts, ImportRow, ImportStatus, ImportSummary, runBatchImport, selectFiles } from '../core/batch-import';
import { MessageService } from '../ui/messages.service';

const STATUS_KEY: Record<ImportStatus, TranslationKey> = {
  queued: 'bi.stQueued', imported: 'bi.stImported', duplicate: 'bi.stDuplicate', mixed: 'bi.stMixed', rejected: 'bi.stRejected',
  notDicom: 'bi.stNotDicom', tooLarge: 'bi.stTooLarge', unreadable: 'bi.stUnreadable', failed: 'bi.stFailed',
};

const EMPTY: ImportSummary = { imported: 0, duplicate: 0, skipped: 0, failed: 0, stopped: false, gaveUp: null };

/** Closes with the number of files that reached the PACS (0 when none), so the worklist knows whether to reload. */
export type BatchImportResult = number;

/**
 * "Batch Import" (the folder icon of the worklist toolbar): sends the DICOM files of a folder on this computer to the
 * PACS. Folder and file access go through the desktop bridge (the main process reads the files; this window never gets a
 * path), the upload through the API, which only administrators and technicians may call.
 */
@Component({
  selector: 'pp-batch-import-dialog',
  standalone: true,
  imports: [FormsModule, ScrollingModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'bi.title' | t" (closed)="close()">
      <fieldset class="opts">
        <legend>{{ 'bi.options' | t }}</legend>
        <div class="row">
          <label for="bi-dir">{{ 'bi.directory' | t }}</label>
          <input id="bi-dir" class="pp-input path" readonly [value]="folderName()" [placeholder]="'bi.pick' | t" />
          <button type="button" class="pp-btn" [disabled]="running()" (click)="browse()" [title]="'bi.browse' | t">...</button>
        </div>
        <label class="chk"><input type="checkbox" [(ngModel)]="recursive" [disabled]="running()" (ngModelChange)="reselect()" /> {{ 'bi.recursive' | t }}</label>
        <label class="chk"><input type="checkbox" [(ngModel)]="saveOption" [disabled]="running()" /> {{ 'bi.saveOption' | t }}</label>
      </fieldset>

      <fieldset class="result">
        <legend>{{ 'bi.result' | t }}</legend>
        <div class="grid head" role="row">
          <span>{{ 'bi.colFile' | t }}</span><span class="num">{{ 'bi.colSize' | t }}</span><span>{{ 'bi.colStatus' | t }}</span>
        </div>
        <cdk-virtual-scroll-viewport class="list" itemSize="20" minBufferPx="400" maxBufferPx="800">
          <div *cdkVirtualFor="let r of rows(); trackBy: byPath" class="grid line" role="row" [class.bad]="isBad(r.status)" [class.good]="isGood(r.status)">
            <span class="name" [title]="r.relPath">{{ r.relPath }}</span>
            <span class="num">{{ size(r.size) }}</span>
            <span class="st" [title]="r.detail ?? ''">{{ statusKey(r.status) | t }}@if (r.detail) { · {{ r.detail }} }</span>
          </div>
        </cdk-virtual-scroll-viewport>
        @if (!rows().length) { <div class="empty">{{ (folderName() ? 'bi.noFiles' : 'bi.hint0') | t }}</div> }
        <div class="total" role="status" aria-live="polite">{{ 'bi.total' | t: { n: imported() } }}</div>
        <div class="bar" [attr.aria-hidden]="!running()"><div [style.width.%]="percent()"></div></div>
        @if (message(); as m) { <div class="msg" [class.err]="problem()" role="status">{{ m }}</div> }
        @if (truncated()) { <div class="msg warn">{{ 'bi.truncated' | t }}</div> }
      </fieldset>
      <div class="hint">{{ 'bi.hint' | t }}</div>

      <ng-container footer>
        <button type="button" class="pp-btn primary" [disabled]="running() || !queued()" (click)="start()">{{ 'bi.start' | t }}</button>
        <button type="button" class="pp-btn" [disabled]="!running()" (click)="stop()">{{ 'bi.stop' | t }}</button>
        <button type="button" class="pp-btn" (click)="close()">{{ 'common.close' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`
    :host { display: block; }
    fieldset { border: 1px solid #55565b; margin: 0 0 10px; padding: 8px 10px; min-width: 0; }
    legend { padding: 0 6px; color: var(--pp-text-dim); font-size: 11px; }
    .opts { width: min(760px, 88vw); }
    .row { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .row label { width: 110px; flex: none; }
    .path { flex: 1; height: 22px; }
    .chk { display: flex; align-items: center; gap: 6px; margin: 3px 0 0 118px; }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) 90px minmax(0, 260px); gap: 0 8px; align-items: center; }
    .head { background: linear-gradient(#242426, #151516); height: 20px; padding: 0 6px; font-size: 11px; }
    .list { height: 240px; background: var(--pp-bg-panel); border: 1px solid #1a1a1c; }
    .line { height: 20px; padding: 0 6px; font-size: 11px; }
    .line:hover { background: var(--pp-bg-hover); }
    .name, .st { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .num { text-align: right; }
    .line.good .st { color: var(--pp-ok); } .line.bad .st { color: #ff9b97; }
    .empty { color: var(--pp-text-dim); padding: 6px 2px; }
    .total { margin-top: 6px; }
    .bar { height: 6px; background: #26272a; margin-top: 4px; border: 1px solid #1a1a1c; }
    .bar div { height: 100%; background: #4a90d9; transition: width .2s; }
    .msg { margin-top: 6px; } .err { color: #ff9b97; } .warn { color: var(--pp-warn); }
    .hint { color: var(--pp-text-dim); font-size: 11px; }
  `],
})
export class BatchImportDialogComponent implements OnDestroy {
  readonly ref = inject<DialogRef<BatchImportResult>>(DialogRef);
  private readonly bridge = inject(DesktopBridge);
  private readonly uploader = inject(DicomUploadService);
  private readonly prefs = inject(PrefsService);
  private readonly i18n = inject(I18nService);
  private readonly messages = inject(MessageService);

  readonly folderName = signal('');
  readonly rows = signal<ImportRow[]>([]);
  readonly summary = signal<ImportSummary>(EMPTY);
  readonly running = signal(false);
  readonly truncated = signal(false);
  readonly message = signal('');
  readonly problem = signal(false);
  recursive = this.prefs.prefs().importRecursive ?? true;
  saveOption = false;

  private handleId = '';
  private listed: FolderFileInfo[] = [];
  private ctl: AbortController | null = null;

  readonly imported = computed(() => this.summary().imported);
  readonly queued = computed(() => this.rows().some((r) => r.status === 'queued'));
  readonly percent = computed(() => {
    const all = this.rows();
    return all.length ? Math.round((all.filter((r) => r.status !== 'queued').length / all.length) * 100) : 0;
  });

  readonly byPath = (_: number, r: ImportRow): string => r.relPath;
  readonly statusKey = (s: ImportStatus): TranslationKey => STATUS_KEY[s];
  readonly isGood = (s: ImportStatus): boolean => s === 'imported' || s === 'duplicate' || s === 'mixed';
  readonly isBad = (s: ImportStatus): boolean => s === 'rejected' || s === 'failed' || s === 'unreadable' || s === 'tooLarge';

  size(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  async browse(): Promise<void> {
    if (!this.bridge.isDesktop) { await this.messages.alert(this.i18n.t('bi.needsDesktop')); return; }
    const loc = await this.bridge.pickFolder('dicom-cd');
    if (!loc) return;
    this.message.set('');
    this.problem.set(false);
    this.summary.set(EMPTY);
    this.folderName.set(loc.name);
    try {
      const listing = await this.bridge.listFolder(loc.handleId);
      this.handleId = loc.handleId;
      this.listed = listing.files;
      this.truncated.set(listing.truncated);
      this.reselect();
    } catch {
      this.listed = [];
      this.rows.set([]);
      this.message.set(this.i18n.t('bi.errList'));
      this.problem.set(true);
    }
  }

  /** The list of files to send follows the sub-folder option. */
  reselect(): void {
    if (this.running()) return;
    this.rows.set(selectFiles(this.listed, { recursive: this.recursive }).map((f) => ({ relPath: f.relPath, size: f.size, status: 'queued' as const })));
    this.summary.set(EMPTY);
    this.message.set('');
  }

  async start(): Promise<void> {
    if (this.running() || !this.handleId || !this.queued()) return;
    if (this.saveOption) this.prefs.patch({ importRecursive: this.recursive });
    const ctl = new AbortController();
    this.ctl = ctl;
    this.running.set(true);
    this.message.set(this.i18n.t('bi.working'));
    this.problem.set(false);
    const handleId = this.handleId;
    const ports: ImportPorts = {
      head: (rel, n) => this.bridge.readFileHead(handleId, rel, n),
      read: (rel) => this.bridge.readFile(handleId, rel),
      upload: (parts, signal) => this.uploader.upload(parts, signal),
      sleep: (ms, signal) => new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('stopped')); }, { once: true });
      }),
    };
    try {
      const { summary } = await runBatchImport(
        this.listed, { recursive: this.recursive }, ports, ctl.signal,
        (changes, s) => {
          if (changes.length) this.rows.update((all) => { const next = all.slice(); for (const c of changes) next[c.at] = c.row; return next; });
          this.summary.set(s);
        },
      );
      this.finish(summary);
    } catch {
      this.message.set(this.i18n.t('bi.errUnexpected'));
      this.problem.set(true);
    } finally {
      this.running.set(false);
      this.ctl = null;
    }
  }

  private finish(s: ImportSummary): void {
    if (s.gaveUp) {
      this.message.set(this.i18n.t('bi.gaveUp', { reason: s.gaveUp }));
      this.problem.set(true);
    } else if (s.stopped) {
      this.message.set(this.i18n.t('bi.stopped'));
    } else {
      this.message.set(this.i18n.t('bi.finished', { imported: s.imported, dup: s.duplicate, skipped: s.skipped, failed: s.failed }));
      this.problem.set(s.failed > 0);
    }
  }

  stop(): void {
    this.ctl?.abort();
  }

  close(): void {
    this.ctl?.abort();
    this.ref.close(this.summary().imported);
  }

  ngOnDestroy(): void {
    this.ctl?.abort();
  }
}

