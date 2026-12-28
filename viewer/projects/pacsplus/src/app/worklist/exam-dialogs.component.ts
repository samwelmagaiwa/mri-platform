import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  EMPTY, Observable, ReplaySubject, catchError, exhaustMap, filter, firstValueFrom, map, of, switchMap, take, takeUntil, timer,
} from 'rxjs';
import type { FhirOrder, StudyDetail, StudySendJob, StudySummary } from '@mri/core/models/study.model';
import { FhirOrderService, StudyService } from '@mri/core/services/study.service';
import { DicomServersApi, SendDestination } from '../dicom-servers/dicom-servers.api';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { allPages } from '../core/all-pages';
import { apiError } from '../core/api-error';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { CorrectionService } from '../core/correction.service';
import { DicomWebService } from '../core/dicomweb.service';
import { Tag, str, formatPersonName } from '../core/dicom-json';
import { displayName, displayDateTime } from './exam.model';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';

export interface ExamDialogData { exam: StudySummary; serverUrl?: string | null }

// ── Send to DICOM Storage SCP ────────────────────────────────────────────────
/** How often, and how many times, the send dialog asks how a job went before leaving it to run. */
const SEND_POLL_MS = 2000;
const SEND_POLL_LIMIT = 60;

/** `continues`: the job was accepted but had not finished when the dialog stopped asking. */
type SendState = 'idle' | 'sending' | 'sent' | 'continues' | 'failed';

const isFinished = (job: StudySendJob | undefined): job is StudySendJob & { status: 'DONE' | 'FAILED' } =>
  job?.status === 'DONE' || job?.status === 'FAILED';

@Component({
  selector: 'pp-send-scp-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'xd.scpTitle' | t" (closed)="ref.close()">
      <div class="info">{{ name(data.exam) }} – {{ data.exam.description }}</div>
      @if (loading()) { <div>{{ 'xd.scpLoading' | t }}</div> }
      @else if (!nodes().length) { <div class="warn">{{ 'xd.scpNone' | t }}</div> }
      @else {
        <label>{{ 'xd.scpDestination' | t }}
          <select class="pp-select wide" [(ngModel)]="node">
            @for (n of nodes(); track n.name) { <option [value]="n.name">{{ label(n) }}</option> }
          </select>
        </label>
      }
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      @switch (state()) {
        @case ('sending') { <div class="status" role="status">{{ 'xd.scpSending' | t }}</div> }
        @case ('sent') { <div class="status ok" role="status">{{ 'xd.scpSent' | t }}</div> }
        @case ('continues') { <div class="status warn" role="status">{{ 'xd.scpContinues' | t }}</div> }
        @case ('failed') { <div class="err" role="alert">{{ 'xd.scpNotDelivered' | t }}</div> }
      }
      <ng-container footer>
        <button class="pp-btn" (click)="ref.close()">{{ 'common.close' | t }}</button>
        <button class="pp-btn primary" [disabled]="!node || (state() !== 'idle' && state() !== 'failed')" (click)="send()">{{ 'common.send' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.info { margin-bottom: 10px; color: var(--pp-text-dim); } label { display: flex; flex-direction: column; gap: 3px; min-width: 380px; } .wide { width: 100%; }
            .err { color: #ff8e8a; margin-top: 8px; max-width: 380px; } .status { margin-top: 8px; max-width: 380px; } .ok { color: var(--pp-ok); } .warn { color: var(--pp-warn); }`],
})
export class SendScpDialogComponent implements OnInit, OnDestroy {
  readonly data = inject<ExamDialogData>(DIALOG_DATA);
  private readonly i18n = inject(I18nService);
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly servers = inject(DicomServersApi);
  private readonly auth = inject(PpAuthService);
  private readonly studies = inject(StudyService);
  readonly nodes = signal<SendDestination[]>([]);
  readonly loading = signal(true);
  readonly state = signal<SendState>('idle');
  readonly error = signal('');
  node = '';
  readonly name = displayName;
  /** Replays, so polling that would start after the dialog closed does not start. */
  private readonly closed = new ReplaySubject<void>(1);

  ngOnInit(): void {
    this.servers.destinations(this.auth.hasRole('ADMIN')).subscribe({
      next: (n) => { this.nodes.set(n); this.node = n[0]?.name ?? ''; this.loading.set(false); },
      error: (e) => { this.error.set(apiError(e, this.i18n, 'xd.apiFallbackLoad')); this.loading.set(false); },
    });
  }

  label(n: SendDestination): string {
    const detail = n.address ?? n.location;
    return detail ? `${n.name} (${detail})` : n.name;
  }

  ngOnDestroy(): void {
    this.closed.next();
  }

  send(): void {
    this.state.set('sending');
    this.error.set('');
    const studyId = this.data.exam.id;
    // Closing the dialog ends the polling only: the request that queues the send is left to finish.
    this.studies.sendStudy(studyId, this.node).pipe(switchMap((job) => this.outcome(studyId, job))).subscribe({
      next: (job) => this.state.set(job.status === 'DONE' ? 'sent' : 'failed'),
      error: (e) => { this.state.set('idle'); this.error.set(apiError(e, this.i18n, 'xd.scpFail')); },
      complete: () => { if (this.state() === 'sending') this.state.set('continues'); },
    });
  }

  /** The job once it has finished; completes without a value if it is still running when asking stops. */
  private outcome(studyId: string, queued: StudySendJob): Observable<StudySendJob> {
    if (isFinished(queued)) return of(queued);
    return timer(SEND_POLL_MS, SEND_POLL_MS).pipe(
      takeUntil(this.closed),
      take(SEND_POLL_LIMIT),
      // A failed status request says nothing about the send: ask again next time.
      exhaustMap(() => this.studies.listSendJobs(studyId).pipe(catchError(() => EMPTY))),
      map((jobs) => jobs.find((job) => job.id === queued.id)),
      filter(isFinished),
      take(1),
    );
  }
}

// ── Modify Exam (correct the patient on stored images) ───────────────────────
@Component({
  selector: 'pp-modify-exam-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'xd.modifyTitle' | t" (closed)="ref.close(false)">
      <div class="grid">
        <label>{{ 'xd.patientId' | t }}<input class="pp-input" [(ngModel)]="f.patientId" maxlength="64" /></label>
        <label>{{ 'xd.familyName' | t }}<input class="pp-input" [(ngModel)]="f.familyName" maxlength="100" /></label>
        <label>{{ 'xd.givenName' | t }}<input class="pp-input" [(ngModel)]="f.givenName" maxlength="100" /></label>
        <label>{{ 'xd.birthDate' | t }}<input class="pp-input" type="date" [(ngModel)]="f.birthDate" /></label>
        <label>{{ 'xd.sex' | t }}
          <select class="pp-select" [(ngModel)]="f.sex"><option value="">—</option><option value="M">M</option><option value="F">F</option><option value="O">O</option></select>
        </label>
        <label class="full">{{ 'xd.reasonHistory' | t }}
          <input class="pp-input" [(ngModel)]="f.reason" maxlength="500" />
        </label>
      </div>
      <p class="note">{{ 'xd.modifyNote' | t }}</p>
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      <ng-container footer>
        <button class="pp-btn" (click)="ref.close(false)">{{ 'common.cancel' | t }}</button>
        <button class="pp-btn primary" [disabled]="busy() || !valid()" (click)="apply()">{{ 'common.update' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; min-width: 460px; } label { display: flex; flex-direction: column; gap: 3px; } .full { grid-column: 1 / -1; }
            .note { color: var(--pp-text-dim); margin: 10px 0 0; max-width: 460px; } .err { color: #ff8e8a; margin-top: 8px; }`],
})
export class ModifyExamDialogComponent implements OnInit {
  readonly data = inject<ExamDialogData>(DIALOG_DATA);
  private readonly i18n = inject(I18nService);
  readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly corrections = inject(CorrectionService);
  private readonly dicomweb = inject(DicomWebService);
  readonly busy = signal(false);
  readonly error = signal('');
  f = { patientId: '', familyName: '', givenName: '', birthDate: '', sex: '', reason: '' };

  ngOnInit(): void {
    const [family, given] = (this.data.exam.patientName ?? '').split(/\^|\s+/, 2);
    this.f.patientId = this.data.exam.patientId ?? '';
    this.f.familyName = family ?? '';
    this.f.givenName = given ?? '';
    const uid = this.data.exam.studyInstanceUid;
    if (uid) {
      this.dicomweb.getStudyAttributes(uid).subscribe((a) => {
        const da = str(a ?? undefined, Tag.PatientBirthDate);
        if (/^\d{8}$/.test(da)) this.f.birthDate = `${da.slice(0, 4)}-${da.slice(4, 6)}-${da.slice(6, 8)}`;
        const sex = str(a ?? undefined, Tag.PatientSex);
        if (['M', 'F', 'O'].includes(sex)) this.f.sex = sex;
      });
    }
  }

  valid(): boolean {
    return !!this.f.patientId.trim() && !!this.f.familyName.trim() && this.f.reason.trim().length >= 10;
  }

  apply(): void {
    this.busy.set(true);
    this.error.set('');
    this.corrections.correctPatient(this.data.exam.id, {
      patientId: this.f.patientId.trim(), familyName: this.f.familyName.trim(), givenName: this.f.givenName.trim() || undefined,
      birthDate: this.f.birthDate || null, sex: this.f.sex || null, reason: this.f.reason.trim(),
    }).subscribe({
      next: () => this.ref.close(true),
      error: (e) => { this.busy.set(false); this.error.set(apiError(e, this.i18n, 'xd.modifyFail')); },
    });
  }
}

// ── Merge Exam (another exam of the same patient into this one) ──────────────
@Component({
  selector: 'pp-merge-exam-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'xd.mergeTitle' | t" (closed)="ref.close(false)">
      <div class="info">{{ 'xd.mergeInto' | t: { name: name(data.exam), description: data.exam.description ?? '', date: when(data.exam.receivedAt) } }}</div>
      @if (loading()) { <div>{{ 'xd.mergeLoading' | t }}</div> }
      @else if (!candidates().length) { <div class="warn">{{ 'xd.mergeNone' | t }}</div> }
      @else {
        <label>{{ 'xd.mergeMove' | t }}
          <select class="pp-select wide" [(ngModel)]="sourceId">
            @for (c of candidates(); track c.id) { <option [value]="c.id">{{ 'xd.mergeOption' | t: { date: when(c.receivedAt), modality: c.modality ?? '', description: c.description ?? '', count: c.seriesCount } }}</option> }
          </select>
        </label>
        <label>{{ 'msg.reasonMin' | t }}<input class="pp-input wide" [(ngModel)]="reason" maxlength="500" /></label>
      }
      <p class="note">{{ 'xd.mergeNote' | t }}</p>
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      <ng-container footer>
        <button class="pp-btn" (click)="ref.close(false)">{{ 'common.cancel' | t }}</button>
        <button class="pp-btn primary danger" [disabled]="busy() || !sourceId || reason.trim().length < 10" (click)="merge()">{{ 'xd.mergeBtn' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`label { display: flex; flex-direction: column; gap: 3px; min-width: 460px; margin-top: 8px; } .wide { width: 100%; } .info { color: var(--pp-text-dim); }
            .note { color: var(--pp-text-dim); max-width: 460px; } .err { color: #ff8e8a; } .warn { color: var(--pp-warn); }`],
})
export class MergeExamDialogComponent implements OnInit {
  readonly data = inject<ExamDialogData>(DIALOG_DATA);
  private readonly i18n = inject(I18nService);
  readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly studies = inject(StudyService);
  private readonly corrections = inject(CorrectionService);
  readonly candidates = signal<StudySummary[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  sourceId = '';
  reason = '';
  readonly name = displayName;
  readonly when = displayDateTime;

  ngOnInit(): void {
    if (!this.data.exam.patientId) { this.loading.set(false); return; }
    const patientId = this.data.exam.patientId;
    allPages((page) => this.studies.getWorklist({ patientId, page, size: 500 }))
      .then((all) => {
        this.candidates.set(all.filter((s) => s.id !== this.data.exam.id));
        this.sourceId = this.candidates()[0]?.id ?? '';
        this.loading.set(false);
      })
      .catch((e) => { this.error.set(apiError(e, this.i18n, 'xd.mergeLoadFail')); this.loading.set(false); });
  }

  merge(): void {
    this.busy.set(true);
    this.corrections.merge(this.data.exam.id, this.sourceId, this.reason.trim()).subscribe({
      next: () => this.ref.close(true),
      error: (e) => { this.busy.set(false); this.error.set(apiError(e, this.i18n, 'xd.mergeFail')); },
    });
  }
}

// ── Split Exam (series into a new exam) ──────────────────────────────────────
@Component({
  selector: 'pp-split-exam-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'xd.splitTitle' | t" (closed)="ref.close(false)">
      <div class="info">{{ name(data.exam) }} – {{ data.exam.description }}</div>
      @if (loading()) { <div>{{ 'xd.splitLoading' | t }}</div> }
      @else {
        <div class="list" role="group" [attr.aria-label]="'xd.splitAria' | t">
          @for (s of detail()?.series ?? []; track s.id) {
            <label class="row"><input type="checkbox" [checked]="chosen().has(s.id)" (change)="toggle(s.id)" />
              <span class="n">{{ s.seriesNumber }}</span><span class="d">{{ s.description || ('common.noDescription' | t) }}</span><span class="c">{{ 'xd.splitImg' | t: { n: s.imageCount } }}</span></label>
          }
        </div>
        <label class="reason">{{ 'msg.reasonMin' | t }}<input class="pp-input" [(ngModel)]="reason" maxlength="500" /></label>
      }
      <p class="note">{{ 'xd.splitNote' | t }}</p>
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      <ng-container footer>
        <button class="pp-btn" (click)="ref.close(false)">Cancel</button>
        <button class="pp-btn primary" [disabled]="busy() || !chosen().size || reason.trim().length < 10" (click)="split()">{{ 'xd.splitBtn' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.list { min-width: 460px; max-height: 260px; overflow: auto; background: var(--pp-bg-input); border: 1px solid #1c1c1e; margin: 8px 0; }
            .row { display: flex; gap: 8px; padding: 3px 6px; align-items: center; } .row:hover { background: var(--pp-bg-hover); } .n { width: 28px; text-align: right; color: var(--pp-text-dim); } .d { flex: 1; } .c { color: var(--pp-text-dim); }
            .reason { display: flex; flex-direction: column; gap: 3px; } .info { color: var(--pp-text-dim); } .note { color: var(--pp-text-dim); max-width: 460px; } .err { color: #ff8e8a; }`],
})
export class SplitExamDialogComponent implements OnInit {
  readonly data = inject<ExamDialogData>(DIALOG_DATA);
  private readonly i18n = inject(I18nService);
  readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly studies = inject(StudyService);
  private readonly corrections = inject(CorrectionService);
  readonly detail = signal<StudyDetail | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly chosen = signal<Set<string>>(new Set());
  reason = '';
  readonly name = displayName;

  ngOnInit(): void {
    this.studies.getStudy(this.data.exam.id).subscribe({
      next: (d) => { this.detail.set(d); this.loading.set(false); },
      error: (e) => { this.error.set(apiError(e, this.i18n, 'xd.splitLoadFail')); this.loading.set(false); },
    });
  }

  toggle(id: string): void {
    this.chosen.update((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  split(): void {
    this.busy.set(true);
    this.corrections.split(this.data.exam.id, [...this.chosen()], this.reason.trim()).subscribe({
      next: () => this.ref.close(true),
      error: (e) => { this.busy.set(false); this.error.set(apiError(e, this.i18n, 'xd.splitFail')); },
    });
  }
}

// ── Merge Patient (give this exam another patient's identity) ────────────────
@Component({
  selector: 'pp-merge-patient-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'xd.mpTitle' | t" (closed)="ref.close(false)">
      <div class="info">{{ 'xd.mpThisExam' | t: { id: data.exam.patientId ?? '', name: name(data.exam) } }}</div>
      <label>{{ 'xd.mpFind' | t }}
        <div class="find"><input class="pp-input" [(ngModel)]="query" (keydown.enter)="search()" /><button class="pp-btn" (click)="search()">{{ 'common.search' | t }}</button></div>
      </label>
      @if (results().length) {
        <div class="list" role="listbox" [attr.aria-label]="'xd.mpResultsAria' | t">
          @for (p of results(); track p.id) {
            <div class="row" role="option" [class.sel]="target()?.id === p.id" [attr.aria-selected]="target()?.id === p.id" (click)="target.set(p)">{{ p.id }} · {{ p.name }}</div>
          }
        </div>
      } @else if (searched()) { <div class="warn">{{ 'xd.mpNone' | t }}</div> }
      <label>{{ 'msg.reasonMin' | t }}<input class="pp-input wide" [(ngModel)]="reason" maxlength="500" /></label>
      <p class="note">{{ 'xd.mpNote' | t }}</p>
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      <ng-container footer>
        <button class="pp-btn" (click)="ref.close(false)">Cancel</button>
        <button class="pp-btn primary" [disabled]="busy() || !target() || reason.trim().length < 10" (click)="merge()">{{ 'xd.mergeBtn' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`label { display: flex; flex-direction: column; gap: 3px; min-width: 460px; margin-top: 8px; } .find { display: flex; gap: 6px; } .find .pp-input { flex: 1; } .wide { width: 100%; }
            .list { max-height: 160px; overflow: auto; background: var(--pp-bg-input); border: 1px solid #1c1c1e; margin-top: 6px; } .row { padding: 3px 6px; } .row:hover { background: var(--pp-bg-hover); } .row.sel { background: var(--pp-accent); }
            .info, .note { color: var(--pp-text-dim); max-width: 460px; } .err { color: #ff8e8a; } .warn { color: var(--pp-warn); margin-top: 6px; }`],
})
export class MergePatientDialogComponent {
  readonly data = inject<ExamDialogData>(DIALOG_DATA);
  private readonly i18n = inject(I18nService);
  readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly studies = inject(StudyService);
  private readonly corrections = inject(CorrectionService);
  private readonly dicomweb = inject(DicomWebService);
  readonly results = signal<{ id: string; name: string; studyUid: string | null }[]>([]);
  readonly target = signal<{ id: string; name: string; studyUid: string | null } | null>(null);
  readonly searched = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  query = '';
  reason = '';
  readonly name = displayName;

  search(): void {
    if (!this.query.trim()) return;
    const q = this.query.trim();
    allPages((page) => this.studies.getWorklist({ q, page, size: 500 }))
      .then((all) => {
        const seen = new Map<string, { id: string; name: string; studyUid: string | null }>();
        for (const s of all) {
          if (s.patientId && s.patientId !== this.data.exam.patientId && !seen.has(s.patientId)) {
            seen.set(s.patientId, { id: s.patientId, name: s.patientName ?? '', studyUid: s.studyInstanceUid });
          }
        }
        this.results.set([...seen.values()]);
        this.searched.set(true);
      })
      .catch((e) => this.error.set(apiError(e, this.i18n, 'xd.mpSearchFail')));
  }

  merge(): void {
    const t = this.target();
    if (!t) return;
    this.busy.set(true);
    const attrs$ = t.studyUid ? firstValueFrom(this.dicomweb.getStudyAttributes(t.studyUid)) : Promise.resolve(null);
    attrs$.then((a) => {
      const full = formatPersonName(t.name);
      const [family, ...rest] = full.split(' ');
      const da = str(a ?? undefined, Tag.PatientBirthDate);
      const sex = str(a ?? undefined, Tag.PatientSex);
      this.corrections.correctPatient(this.data.exam.id, {
        patientId: t.id, familyName: family || full, givenName: rest.join(' ') || undefined,
        birthDate: /^\d{8}$/.test(da) ? `${da.slice(0, 4)}-${da.slice(4, 6)}-${da.slice(6, 8)}` : null,
        sex: ['M', 'F', 'O'].includes(sex) ? sex : null, reason: this.reason.trim(),
      }).subscribe({
        next: () => this.ref.close(true),
        error: (e) => { this.busy.set(false); this.error.set(apiError(e, this.i18n, 'xd.mergeFail')); },
      });
    });
  }
}

// ── Refer To (secure share link for the referring clinician) ─────────────────
@Component({
  selector: 'pp-refer-dialog',
  standalone: true,
  imports: [DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'xd.referTitle' | t" (closed)="ref.close()">
      <div class="info">{{ name(data.exam) }} – {{ data.exam.description }}</div>
      @if (!link()) { <p>{{ 'xd.referIntro' | t }}</p> }
      @else {
        <input class="pp-input wide" readonly [value]="link()" (focus)="$any($event.target).select()" [attr.aria-label]="'xd.referAria' | t" />
        <p class="note">{{ 'xd.referExpires' | t: { when: expires() } }}</p>
      }
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      <ng-container footer>
        <button class="pp-btn" (click)="ref.close()">{{ 'common.close' | t }}</button>
        @if (!link()) { <button class="pp-btn primary" [disabled]="busy()" (click)="create()">{{ 'xd.referCreate' | t }}</button> }
        @else { <button class="pp-btn primary" (click)="copy()">{{ copied() ? ('common.copied' | t) : ('common.copy' | t) }}</button> }
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.wide { width: 440px; } .info, .note { color: var(--pp-text-dim); } p { max-width: 440px; line-height: 1.4; } .err { color: #ff8e8a; }`],
})
export class ReferDialogComponent {
  readonly data = inject<ExamDialogData>(DIALOG_DATA);
  private readonly i18n = inject(I18nService);
  readonly ref = inject<DialogRef<void>>(DialogRef);
  private readonly studies = inject(StudyService);
  readonly link = signal('');
  readonly expires = signal('');
  readonly busy = signal(false);
  readonly copied = signal(false);
  readonly error = signal('');
  readonly name = displayName;

  create(): void {
    this.busy.set(true);
    this.studies.createShareLink(this.data.exam.id).subscribe({
      next: (l) => {
        const origin = (this.data.serverUrl ?? location.origin).replace(/\/$/, '');
        this.link.set(`${origin}/share/${l.token ?? ''}`);
        this.expires.set(displayDateTime(l.expiresAt));
        this.busy.set(false);
      },
      error: (e) => { this.busy.set(false); this.error.set(apiError(e, this.i18n, 'xd.referFail')); },
    });
  }

  async copy(): Promise<void> {
    await navigator.clipboard.writeText(this.link());
    this.copied.set(true);
  }
}

// ── Matching Exam (attach this exam to a pending order) ──────────────────────
@Component({
  selector: 'pp-matching-exam-dialog',
  standalone: true,
  imports: [DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'xd.matchTitle' | t" (closed)="ref.close(false)">
      <div class="info">{{ name(data.exam) }} – {{ data.exam.description }}</div>
      @if (loading()) { <div>{{ 'xd.matchLoading' | t }}</div> }
      @else if (!orders().length) { <div class="warn">{{ 'xd.matchNone' | t }}</div> }
      @else {
        <div class="list" role="listbox" [attr.aria-label]="'xd.matchAria' | t">
          @for (o of orders(); track o.id) {
            <div class="row" role="option" [class.sel]="picked() === o.id" [attr.aria-selected]="picked() === o.id" (click)="picked.set(o.id)">
              {{ o.accessionNumber || o.fhirRequestId }} · {{ o.patientName }} · {{ o.modality }} · {{ o.requester }}
            </div>
          }
        </div>
      }
      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      <ng-container footer>
        <button class="pp-btn" (click)="ref.close(false)">{{ 'common.cancel' | t }}</button>
        <button class="pp-btn primary" [disabled]="!picked() || busy()" (click)="match()">{{ 'xd.matchBtn' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.list { min-width: 480px; max-height: 220px; overflow: auto; background: var(--pp-bg-input); border: 1px solid #1c1c1e; margin-top: 8px; } .row { padding: 3px 6px; } .row:hover { background: var(--pp-bg-hover); } .row.sel { background: var(--pp-accent); }
            .info { color: var(--pp-text-dim); } .err { color: #ff8e8a; margin-top: 6px; } .warn { color: var(--pp-warn); margin-top: 6px; }`],
})
export class MatchingExamDialogComponent implements OnInit {
  readonly data = inject<ExamDialogData>(DIALOG_DATA);
  private readonly i18n = inject(I18nService);
  readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly fhir = inject(FhirOrderService);
  readonly orders = signal<FhirOrder[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly picked = signal('');
  readonly error = signal('');
  readonly name = displayName;

  ngOnInit(): void {
    this.fhir.listPending().subscribe({
      next: (o) => { this.orders.set(o); this.loading.set(false); },
      error: (e) => { this.error.set(apiError(e, this.i18n, 'xd.matchLoadFail')); this.loading.set(false); },
    });
  }

  match(): void {
    this.busy.set(true);
    this.fhir.match(this.picked(), this.data.exam.id).subscribe({
      next: () => this.ref.close(true),
      error: (e) => { this.busy.set(false); this.error.set(apiError(e, this.i18n, 'xd.matchFail')); },
    });
  }
}
