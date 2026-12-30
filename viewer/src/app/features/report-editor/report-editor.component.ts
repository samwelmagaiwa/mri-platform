import {
  Component,
  OnInit,
  inject,
  signal,
  computed,
  effect,
  untracked,
  ChangeDetectionStrategy
} from '@angular/core';

import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { switchMap, catchError, of } from 'rxjs';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { StudyService } from '../../core/services/study.service';
import { ReportOutputService } from '../../core/services/report-output.service';
import { ReportService } from '../../core/services/report.service';
import { ReportLockSession } from '../../core/services/report-lock.session';
import { ReportTemplateService } from '../../core/services/study.service';
import { ReportTemplate } from '../../core/models/study.model';
import { AnalysisService } from '../../core/services/analysis.service';
import { StudyDetail } from '../../core/models/study.model';
import { Report } from '../../core/models/report.model';
import { AnalysisJob, SuggestedRegion } from '../../core/models/analysis.model';
import { buildAiDraft, collectFindings } from './ai-report-draft';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

@Component({
    selector: 'app-report-editor',
    imports: [
    ReactiveFormsModule,
    StatusBadgeComponent,
    RouterLink,
    MatCardModule,
    MatInputModule,
    MatFormFieldModule,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    MatSelectModule,
    MatSnackBarModule,
    MatDialogModule
],
    providers: [ReportLockSession],
    templateUrl: './report-editor.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './report-editor.component.scss'
})
export class ReportEditorComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly studyService = inject(StudyService);
  private readonly reportService = inject(ReportService);
  private readonly analysisService = inject(AnalysisService);
  private readonly templateService = inject(ReportTemplateService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly reportOutput = inject(ReportOutputService);
  private readonly dialog = inject(MatDialog);
  /** Keeps two people from writing this report at once; the page stays readable for everyone else. */
  readonly lock = inject(ReportLockSession);
  /** True while the form is being filled with the saved copy, which is not the user writing. */
  private showingSaved = false;

  readonly studyId = signal<string>('');
  readonly analysisJob = signal<AnalysisJob | null>(null);
  readonly study = signal<StudyDetail | null>(null);
  readonly report = signal<Report | null>(null);
  readonly dicomMeta = signal<Record<string, { vr: string; Value?: unknown[] }> | null>(null);

  readonly loadingStudy = signal(false);
  readonly loadingReport = signal(false);
  readonly saving = signal(false);
  readonly signing = signal(false);
  readonly addingAddendum = signal(false);

  readonly showAddendumForm = signal(false);
  readonly addendumText = signal('');
  readonly confirmingSign = signal(false);

  // ── Voice dictation ──────────────────────────────────────────────────────
  readonly isListening = signal(false);
  readonly dictationTarget = signal<'content' | 'impression'>('content');
  private recognition: any = null;

  // ── Report templates ─────────────────────────────────────────────────────
  readonly templates = signal<ReportTemplate[]>([]);

  readonly form = this.fb.nonNullable.group({
    content: [''],
    impression: [''],
  });

  readonly initials = computed(() => {
    const raw = (this.study()?.patientName || '').replace(/\^/g, ' ').trim();
    if (!raw) return '?';
    const parts = raw.split(/\s+/).filter(Boolean);
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  });

  /** Form value as a signal — plain `form.value` is not reactive inside computed(). */
  private readonly formValue = toSignal(this.form.valueChanges, { initialValue: this.form.getRawValue() });

  readonly isSigned = computed(() => this.report()?.status === 'SIGNED');
  readonly canSign = computed(
    () => !this.isSigned() && (this.formValue().content?.trim() ?? '').length > 0
  );

  // ── AI-drafted report ────────────────────────────────────────────────────
  readonly aiRegions = signal<SuggestedRegion[]>([]);
  readonly confirmingDraft = signal(false);
  readonly aiFindingCount = computed(() => collectFindings(this.aiRegions()).length);
  /** True when the AI stored coloured overlay images for at least one finding. */
  readonly hasAiImages = computed(() =>
    collectFindings(this.aiRegions()).some(f => !!(f.geo as Record<string, unknown>)['overlay_series_uid']));
  readonly canGenerateDraft = computed(
    () => !this.isSigned() && !this.lock.holder() && this.analysisJob()?.status === 'DONE'
  );
  /** "Not analysed: …" reason when the AI rejected the study (e.g. CT head). */
  readonly aiNotAnalysedReason = computed(() => {
    const j = this.analysisJob();
    return j?.status === 'FAILED' && j.errorMessage ? j.errorMessage.replace(/^Not analysed:\s*/, '') : null;
  });

  constructor() {
    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      if (!this.showingSaved) this.lock.changed();
    });
    // What the other person wrote is loaded before the fields open again; unsaved text here is left alone.
    this.lock.freed.pipe(takeUntilDestroyed()).subscribe(id => {
      if (!this.form.dirty) this.loadReport(id);
    });
    effect(() => {
      const readOnly = this.isSigned() || !!this.lock.holder();
      untracked(() => {
        if (readOnly) {
          this.stopDictation();
          this.form.disable({ emitEvent: false });
        } else {
          this.form.enable({ emitEvent: false });
        }
      });
    });
  }

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('studyId') ?? '';
    this.studyId.set(id);
    this.lock.watch(id);
    this.loadStudy(id);
    this.loadReport(id);
    this.analysisService.getLatestJob(id).pipe(
      catchError(() => of(null))
    ).subscribe(j => {
      this.analysisJob.set(j);
      if (j?.status === 'DONE') this.loadAiRegions(id, j.id);
    });
    this.templateService.list().pipe(catchError(() => of([]))).subscribe(t => this.templates.set(t));
  }

  // ── Voice dictation ──────────────────────────────────────────────────────
  get speechSupported(): boolean {
    return !!(window as any).SpeechRecognition || !!(window as any).webkitSpeechRecognition;
  }

  toggleDictation(target: 'content' | 'impression'): void {
    if (this.lock.holder()) return;
    if (this.isListening()) {
      this.stopDictation();
    } else {
      this.startDictation(target);
    }
  }

  private startDictation(target: 'content' | 'impression'): void {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) { this.snackBar.open('Voice dictation not supported in this browser', 'Dismiss', { duration: 4000 }); return; }
    this.dictationTarget.set(target);
    this.recognition = new SR();
    this.recognition.continuous = true;
    this.recognition.interimResults = true;
    this.recognition.lang = 'en-US';

    let baseText = this.form.get(target)?.value ?? '';
    this.recognition.onresult = (event: any) => {
      let interim = '';
      let final = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) { final += t + ' '; } else { interim += t; }
      }
      if (final) { baseText += final; }
      this.form.patchValue({ [target]: baseText + interim });
    };
    this.recognition.onerror = () => { this.isListening.set(false); };
    this.recognition.onend   = () => { this.isListening.set(false); };
    this.recognition.start();
    this.isListening.set(true);
  }

  private stopDictation(): void {
    this.recognition?.stop();
    this.isListening.set(false);
  }

  // ── Template picker ──────────────────────────────────────────────────────
  applyTemplate(template: ReportTemplate): void {
    if (this.lock.holder()) return;
    const v = this.form.getRawValue();
    const apply = () => {
      this.form.patchValue({ content: template.body, impression: '' });
      this.form.markAsDirty();
    };
    if (!v.content?.trim() && !v.impression?.trim()) { apply(); return; }
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: 'Apply this template? Your current text will be replaced.' },
      width: '400px',
    }).afterClosed().subscribe(ok => { if (ok) apply(); });
  }

  dicomStr(tag: string): string {
    const entry = this.dicomMeta()?.[tag];
    if (!entry?.Value?.length) return '—';
    const v = entry.Value[0];
    if (typeof v === 'object' && v !== null && 'Alphabetic' in (v as object)) {
      return (v as Record<string, string>)['Alphabetic'] || '—';
    }
    return String(v ?? '—');
  }

  formatDicomDate(tag: string): string {
    const raw = this.dicomStr(tag);
    if (raw === '—' || raw.length !== 8) return raw;
    return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
  }

  private loadDicomMeta(): void {
    const uid = this.study()?.studyInstanceUid;
    if (!uid) return;
    this.http.get<Record<string, { vr: string; Value?: unknown[] }>[]>(
      `/api/v1/dicomweb/studies?StudyInstanceUID=${encodeURIComponent(uid)}&includefield=all`
    ).pipe(catchError(() => of([]))).subscribe(arr => {
      if (arr?.length) this.dicomMeta.set(arr[0]);
    });
  }

  private loadStudy(id: string): void {
    this.loadingStudy.set(true);
    this.studyService.getStudy(id).subscribe({
      next: (s) => {
        this.study.set(s);
        this.loadingStudy.set(false);
        this.loadDicomMeta();
      },
      error: () => {
        this.snackBar.open('Could not load study details', 'Dismiss', { panelClass: 'snack-error' });
        this.loadingStudy.set(false);
      },
    });
  }

  private loadReport(id: string): void {
    this.loadingReport.set(true);
    this.reportService.getReport(id).subscribe({
      next: (r) => {
        if (!r) {                     // no report written yet — start a new draft
          this.loadingReport.set(false);
          return;
        }
        this.report.set(r);
        this.showingSaved = true;
        this.form.patchValue({ content: r.content, impression: r.impression ?? '' });
        this.form.markAsPristine();
        this.showingSaved = false;
        this.loadingReport.set(false);
      },
      error: (err) => {
        if (err.status !== 404) {
          this.snackBar.open('Could not load existing report', 'Dismiss', { panelClass: 'snack-error' });
        }
        this.loadingReport.set(false);
      },
    });
  }

  private draft() {
    const { content, impression } = this.form.getRawValue();
    return { content, impression: impression || null, baseRevision: this.report()?.revision ?? 0 };
  }

  /** The server refused the write because somebody else is on the report: show who. */
  private noteRefusal(status: number): void {
    if (status === 423) void this.lock.refresh();
  }

  saveDraft(): void {
    this.saving.set(true);
    this.reportService
      .saveReport(this.studyId(), this.draft())
      .subscribe({
        next: (r) => {
          this.report.set(r);
          this.form.markAsPristine();
          this.saving.set(false);
          this.snackBar.open('Draft saved successfully', 'OK', { panelClass: 'snack-success' });
        },
        error: (err) => {
          this.snackBar.open(err.error?.error ?? 'Failed to save draft', 'Dismiss', { panelClass: 'snack-error' });
          this.saving.set(false);
          this.noteRefusal(err.status);
        },
      });
  }

  private loadAiRegions(studyId: string, jobId: string): void {
    this.analysisService.getRegions(studyId, jobId).pipe(
      catchError(() => of([] as SuggestedRegion[]))
    ).subscribe(r => this.aiRegions.set(r));
  }

  /** Fill the form with an AI draft; ask first if the radiologist has already typed something. */
  generateDraft(): void {
    const v = this.form.getRawValue();
    if ((v.content?.trim() || v.impression?.trim()) && !this.confirmingDraft()) {
      this.confirmingDraft.set(true);
      return;
    }
    const job = this.analysisJob();
    if (!job) return;
    const draft = buildAiDraft(this.study(), job, this.aiRegions());
    this.form.patchValue({ content: draft.content, impression: draft.impression });
    this.form.markAsDirty();
    this.confirmingDraft.set(false);
    this.snackBar.open(
      draft.findingCount
        ? `AI draft inserted from ${draft.findingCount} finding${draft.findingCount > 1 ? 's' : ''} — review and edit before signing`
        : 'AI draft inserted (no AI findings) — review and edit before signing',
      'OK', { duration: 6000, panelClass: 'snack-success' },
    );
  }

  cancelDraft(): void {
    this.confirmingDraft.set(false);
  }

  requestSign(): void {
    this.confirmingSign.set(true);
  }

  cancelSign(): void {
    this.confirmingSign.set(false);
  }

  sign(): void {
    this.confirmingSign.set(false);
    this.signing.set(true);

    this.reportService
      .saveReport(this.studyId(), this.draft())
      .pipe(
        switchMap(saved => {
          this.report.set(saved); // so that a retry after a failed signature is not taken for an old copy
          return this.reportService.signReport(this.studyId(), saved.revision);
        }),
        catchError((err) => {
          this.snackBar.open(err.error?.error ?? 'Failed to sign report', 'Dismiss', { panelClass: 'snack-error' });
          this.signing.set(false);
          this.noteRefusal(err.status);
          return of(null);
        })
      )
      .subscribe((r) => {
        if (r) {
          this.report.set(r);
          this.lock.release();
          this.signing.set(false);
          this.snackBar.open('Report successfully signed and finalized', 'OK', { panelClass: 'snack-success' });
        }
      });
  }

  openAddendum(): void {
    void this.lock.claim().then(mine => {
      if (mine) this.showAddendumForm.set(true);
    });
  }

  typeAddendum(text: string): void {
    this.addendumText.set(text);
    this.lock.changed();
  }

  closeAddendum(): void {
    this.showAddendumForm.set(false);
    this.lock.release();
  }

  submitAddendum(): void {
    const text = this.addendumText().trim();
    if (!text) return;
    this.addingAddendum.set(true);
    this.reportService.addAddendum(this.studyId(), text).subscribe({
      next: (r) => {
        this.report.set(r);
        this.addendumText.set('');
        this.closeAddendum();
        this.addingAddendum.set(false);
        this.snackBar.open('Addendum attached to report', 'OK', { panelClass: 'snack-success' });
      },
      error: (err) => {
        this.snackBar.open(err.error?.error ?? 'Failed to add addendum', 'Dismiss', { panelClass: 'snack-error' });
        this.addingAddendum.set(false);
        this.noteRefusal(err.status);
      },
    });
  }

  downloadPdf(): void {
    this.reportOutput.downloadPdf(this.studyId(), this.study()?.accessionNumber ?? undefined);
  }

  printPdf(): void {
    this.reportOutput.printPdf(this.studyId());
  }

  back(): void {
    this.router.navigate(['/worklist']);
  }

  formatDate(dateStr: string | null): string {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}
