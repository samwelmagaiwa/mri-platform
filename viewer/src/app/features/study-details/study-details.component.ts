import { Component, DestroyRef, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of } from 'rxjs';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog } from '@angular/material/dialog';
import { StudyService } from '../../core/services/study.service';
import { AnalysisService } from '../../core/services/analysis.service';
import { DicomWebTokenService } from '../../core/services/dicomweb-token.service';
import { ReportOutputService } from '../../core/services/report-output.service';
import { MatMenuModule } from '@angular/material/menu';
import { AuthService } from '../../core/auth/auth.service';
import { hasAccess } from '../../core/auth/feature-access';
import { StudyDetail } from '../../core/models/study.model';
import { AnalysisJob, SuggestedRegion } from '../../core/models/analysis.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';
import { AiFinding, collectFindings } from '../report-editor/ai-report-draft';
import { CriticalResult, dueText } from '../critical-results/critical-results.models';
import { FlagCriticalDialogComponent } from '../critical-results/flag-critical-dialog.component';
import { CorrectionMode, StudyCorrectionDialogComponent } from './study-correction-dialog.component';

/** One entry of the study's correction history (/corrections). */
interface CorrectionRecord {
  id: string;
  action: 'CORRECT_PATIENT' | 'MERGE' | 'SPLIT';
  outcome: 'SUCCESS' | 'FAILED';
  beforeValues: Record<string, unknown>;
  afterValues: Record<string, unknown>;
  reason: string;
  errorMessage: string | null;
  performedAt: string;
}

type DicomJson = Record<string, { vr: string; Value?: unknown[] }>;

interface InfoRow {
  label: string;
  value: string;
  mono?: boolean;
  copy?: boolean;     // show a copy-to-clipboard button
  wide?: boolean;     // long value (UIDs) on its own line
}

/**
 * Study details — patient demographics, study information, referral, AI analysis
 * and DICOM series for one study, in the cdk-admin template look.
 * (Moved out of the report page so the report editor can use the full width.)
 */
@Component({
    selector: 'app-study-details',
    imports: [CommonModule, RouterLink, MatIconModule, MatButtonModule, MatToolbarModule,
        MatTooltipModule, MatProgressBarModule, MatMenuModule, StatusBadgeComponent],
    templateUrl: './study-details.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './study-details.component.scss'
})
export class StudyDetailsComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly http = inject(HttpClient);
  private readonly studies = inject(StudyService);
  private readonly analysis = inject(AnalysisService);
  private readonly clipboard = inject(Clipboard);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private readonly slicerTokens = inject(DicomWebTokenService);
  private readonly dialog = inject(MatDialog);
  private readonly auth = inject(AuthService);

  private readonly roles = computed(() => this.auth.currentUser()?.roles ?? []);
  // Each control is offered only to the roles the API accepts for it (access-matrix.json).
  readonly canFlagCritical = computed(() => hasAccess(this.roles(), 'critical_results'));
  readonly canCorrect = computed(() => hasAccess(this.roles(), 'study_correction'));
  readonly canEditReport = computed(() => hasAccess(this.roles(), 'report_editor'));
  readonly canViewAi = computed(() => hasAccess(this.roles(), 'ai_findings'));
  readonly canReviewAi = inject(AuthService).canReviewAi;
  readonly criticalResults = signal<CriticalResult[]>([]);
  readonly corrections = signal<CorrectionRecord[]>([]);
  readonly dueText = (r: CriticalResult) => dueText(r);

  readonly canUseSlicer = inject(AuthService).canUseSlicer;
  readonly canDownloadDicom = inject(AuthService).canDownloadDicom;
  readonly reportOutput = inject(ReportOutputService);
  readonly launchingSlicer = signal(false);

  readonly studyId = signal('');
  readonly study = signal<StudyDetail | null>(null);
  readonly dicomMeta = signal<DicomJson | null>(null);
  readonly job = signal<AnalysisJob | null>(null);
  readonly regions = signal<SuggestedRegion[]>([]);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);

  // ── Derived ────────────────────────────────────────────────────────────────
  readonly initials = computed(() => {
    const parts = (this.study()?.patientName || '').replace(/\^/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  });

  readonly findings = computed<AiFinding[]>(() => collectFindings(this.regions()));
  readonly hasAiImages = computed(() =>
    this.findings().some(f => !!(f.geo as Record<string, unknown>)['overlay_series_uid']));
  readonly aiModels = computed(() => {
    const names = new Set<string>();
    for (const f of this.findings()) {
      const n = (f.geo as Record<string, unknown>)['ai_function_name'];
      if (typeof n === 'string') names.add(n);
    }
    return [...names];
  });
  readonly notAnalysedReason = computed(() => {
    const j = this.job();
    return j?.status === 'FAILED' && j.errorMessage ? j.errorMessage.replace(/^Not analysed:\s*/, '') : null;
  });

  readonly totalImages = computed(() =>
    (this.study()?.series ?? []).reduce((n, s) => n + (s.imageCount ?? 0), 0) || this.study()?.imageCount || 0);
  readonly sortedSeries = computed(() =>
    [...(this.study()?.series ?? [])].sort((a, b) => (a.seriesNumber ?? 9999) - (b.seriesNumber ?? 9999)));

  readonly patientRows = computed<InfoRow[]>(() => {
    const s = this.study();
    return [
      { label: 'Full name', value: this.personName(s?.patientName) || this.str('00100010') },
      { label: 'Patient ID', value: s?.patientId || this.str('00100020'), mono: true, copy: true },
      { label: 'Date of birth', value: this.dateWithAge('00100030') },
      { label: 'Sex', value: this.sex(this.str('00100040')) },
      { label: 'Other IDs', value: this.str('00101000'), mono: true },
    ];
  });

  readonly studyRows = computed<InfoRow[]>(() => {
    const s = this.study();
    return [
      { label: 'Study date', value: s?.studyDate || this.date('00080020') },
      { label: 'Study time', value: this.time(this.str('00080030')) },
      { label: 'Description', value: s?.description || this.str('00081030') },
      { label: 'Modality', value: s?.modality || this.str('00080060') },
      { label: 'Accession #', value: s?.accessionNumber || this.str('00080050'), mono: true, copy: true },
      { label: 'Study ID', value: this.str('00200010'), mono: true },
      { label: 'Study UID', value: s?.studyInstanceUid || '—', mono: true, copy: true, wide: true },
    ];
  });

  readonly referralRows = computed<InfoRow[]>(() => [
    { label: 'Institution', value: this.str('00080080') },
    { label: 'Referring physician', value: this.personName(this.str('00080090')) || '—' },
    { label: 'Requesting physician', value: this.personName(this.str('00321032')) || '—' },
    { label: 'Received', value: this.study()?.receivedAt ? new Date(this.study()!.receivedAt).toLocaleString('en-GB') : '—' },
  ]);

  // ── Loading ────────────────────────────────────────────────────────────────
  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('studyId') ?? '';
    this.studyId.set(id);
    this.load();
  }

  load(): void {
    const id = this.studyId();
    this.loading.set(true);
    this.error.set(null);
    this.studies.getStudy(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: s => {
        this.study.set(s);
        this.loading.set(false);
        this.loadDicomMeta(s.studyInstanceUid);
      },
      error: () => {
        this.error.set('Could not load this study.');
        this.loading.set(false);
      },
    });
    this.http.get<CriticalResult[]>(`/api/v1/studies/${id}/critical-results`)
      .pipe(catchError(() => of([] as CriticalResult[])), takeUntilDestroyed(this.destroyRef))
      .subscribe(r => this.criticalResults.set(r));
    if (hasAccess(this.roles(), 'study_triage')) {
      this.http.get<CorrectionRecord[]>(`/api/v1/studies/${id}/corrections`)
        .pipe(catchError(() => of([] as CorrectionRecord[])), takeUntilDestroyed(this.destroyRef))
        .subscribe(c => this.corrections.set(c));
    }
    if (this.canViewAi()) {
      this.analysis.getLatestJob(id).pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
        .subscribe(j => {
          this.job.set(j);
          if (j?.status === 'DONE') {
            this.analysis.getRegions(id, j.id).pipe(catchError(() => of([] as SuggestedRegion[])))
              .subscribe(r => this.regions.set(r));
          }
        });
    }
  }

  // ── Critical results & corrections ─────────────────────────────────────────
  flagCritical(): void {
    const s = this.study();
    if (!s) return;
    this.dialog.open(FlagCriticalDialogComponent, {
      maxWidth: '100vw',
      data: { studyId: s.id, patientLabel: `${this.personName(s.patientName)} · ${s.patientId ?? ''} · ${s.accessionNumber ?? ''}` },
    }).afterClosed().subscribe(() => this.load());
  }

  correct(mode: CorrectionMode): void {
    const s = this.study();
    if (!s) return;
    this.dialog.open(StudyCorrectionDialogComponent, { maxWidth: '100vw', data: { mode, study: s } })
      .afterClosed().subscribe(result => {
        if (!result) return;
        this.snackBar.open((result as { message?: string }).message ?? 'Correction applied', 'OK', { duration: 5000 });
        this.load();
      });
  }

  correctionLabel(c: CorrectionRecord): string {
    return { CORRECT_PATIENT: 'Patient corrected', MERGE: 'Studies merged', SPLIT: 'Series split off' }[c.action];
  }

  correctionSummary(c: CorrectionRecord): string {
    if (c.action === 'CORRECT_PATIENT') {
      return `${c.beforeValues['PatientID'] ?? '—'} → ${c.afterValues['PatientID'] ?? '—'}`;
    }
    if (c.action === 'MERGE') return `${c.beforeValues['seriesMoved'] ?? '?'} series merged in`;
    const moved = c.beforeValues['seriesMoved'];
    return `${Array.isArray(moved) ? moved.length : '?'} series moved to a new study`;
  }

  private loadDicomMeta(uid: string | null): void {
    if (!uid) return;
    this.http.get<DicomJson[]>(
      `/api/v1/dicomweb/studies?StudyInstanceUID=${encodeURIComponent(uid)}&includefield=all`,
    ).pipe(catchError(() => of([] as DicomJson[])), takeUntilDestroyed(this.destroyRef))
      .subscribe(arr => { if (arr?.length) this.dicomMeta.set(arr[0]); });
  }

  // ── DICOM formatting helpers ──────────────────────────────────────────────
  str(tag: string): string {
    const entry = this.dicomMeta()?.[tag];
    if (!entry?.Value?.length) return '—';
    const v = entry.Value[0];
    if (typeof v === 'object' && v !== null && 'Alphabetic' in (v as object)) {
      return (v as Record<string, string>)['Alphabetic'] || '—';
    }
    return String(v ?? '—') || '—';
  }

  private date(tag: string): string {
    const raw = this.str(tag);
    return raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
  }

  private dateWithAge(tag: string): string {
    const d = this.date(tag);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    const born = new Date(d), now = new Date();
    let age = now.getFullYear() - born.getFullYear();
    if (now < new Date(now.getFullYear(), born.getMonth(), born.getDate())) age--;
    return `${d} (${age} y)`;
  }

  /** DICOM TM "101233.000" → "10:12:33". */
  private time(raw: string): string {
    const m = raw.match(/^(\d{2})(\d{2})?(\d{2})?/);
    if (!m) return raw;
    return [m[1], m[2] ?? '00', m[3]].filter(Boolean).join(':');
  }

  private sex(raw: string): string {
    return ({ M: 'Male', F: 'Female', O: 'Other' } as Record<string, string>)[raw] ?? raw;
  }

  /** DICOM PN "DOE^JOHN" → "DOE JOHN". */
  private personName(raw: string | null | undefined): string {
    return raw && raw !== '—' ? raw.replace(/\^+/g, ' ').trim() : '';
  }

  // ── 3D Slicer ─────────────────────────────────────────────────────────────
  /**
   * Mints a one-hour, read-only token for this study and hands Slicer a
   * slicer:// link; Slicer then downloads the study over DICOMweb.
   */
  openInSlicer(): void {
    this.launchingSlicer.set(true);
    this.slicerTokens.createLaunch(this.studyId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.launchingSlicer.set(false);
          window.location.assign(this.slicerTokens.slicerUrl(res.studyUid ?? '', res.secret));
          this.snackBar.open(
            'Sent to 3D Slicer. If nothing opens, install 3D Slicer 5.2 or newer on this computer.',
            'OK', { duration: 6000 });
        },
        error: (e: HttpErrorResponse) => {
          this.launchingSlicer.set(false);
          this.snackBar.open(e.error?.message || 'Could not prepare the study for 3D Slicer',
            'Dismiss', { duration: 5000 });
        },
      });
  }

  // ── UI helpers ────────────────────────────────────────────────────────────
  copy(value: string, label: string): void {
    if (!value || value === '—') return;
    this.clipboard.copy(value);
    this.snackBar.open(`${label} copied`, undefined, { duration: 1800 });
  }

  jobPill(status: string | undefined): string {
    switch (status) {
      case 'DONE': return 'pill-green';
      case 'RUNNING': case 'QUEUED': return 'pill-blue';
      case 'FAILED': case 'FAILED_RETRYABLE': return 'pill-red';
      default: return 'pill-grey';
    }
  }

  reviewPill(status: string): string {
    return { ACCEPTED: 'pill-green', EDITED: 'pill-blue', REJECTED: 'pill-red' }[status] ?? 'pill-orange';
  }

  findingSummary(f: AiFinding): string {
    const g = f.geo;
    if (g.finding === 'organ_volumetry') return `${g.organs?.length ?? 0} organs measured`;
    const size = g.mean_axial_diameter_mm ?? g.max_diameter_mm;
    return [size != null ? `${size} mm` : '', g.volume_ml != null ? `${g.volume_ml} mL` : '', g.side ?? '']
      .filter(Boolean).join(' · ') || '—';
  }

  findingColor(f: AiFinding): string {
    return ((f.geo as Record<string, unknown>)['color'] as string) ?? '#7986cb';
  }
}
