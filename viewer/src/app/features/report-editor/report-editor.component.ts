import {
  Component,
  OnInit,
  inject,
  signal,
  computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { switchMap, catchError, of } from 'rxjs';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { StudyService } from '../../core/services/study.service';
import { ReportService } from '../../core/services/report.service';
import { AnalysisService } from '../../core/services/analysis.service';
import { StudyDetail } from '../../core/models/study.model';
import { Report } from '../../core/models/report.model';
import { AnalysisJob } from '../../core/models/analysis.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

@Component({
  selector: 'app-report-editor',
  standalone: true,
  imports: [
    CommonModule,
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
  ],
  templateUrl: './report-editor.component.html',
  styleUrl: './report-editor.component.scss',
})
export class ReportEditorComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly studyService = inject(StudyService);
  private readonly reportService = inject(ReportService);
  private readonly analysisService = inject(AnalysisService);
  private readonly snackBar = inject(MatSnackBar);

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

  readonly form = this.fb.nonNullable.group({
    content: [''],
    impression: [''],
  });

  readonly isSigned = computed(() => this.report()?.status === 'SIGNED');
  readonly canSign = computed(
    () => !this.isSigned() && (this.form.value.content?.trim() ?? '').length > 0
  );

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('studyId') ?? '';
    this.studyId.set(id);
    this.loadStudy(id);
    this.loadReport(id);
    this.analysisService.getLatestJob(id).pipe(
      catchError(() => of(null))
    ).subscribe(j => this.analysisJob.set(j));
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
        this.report.set(r);
        this.form.patchValue({ content: r.content, impression: r.impression ?? '' });
        if (r.status === 'SIGNED') {
          this.form.disable();
        }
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

  saveDraft(): void {
    this.saving.set(true);
    this.reportService
      .saveReport(this.studyId(), {
        content: this.form.value.content ?? '',
        impression: this.form.value.impression || null,
      })
      .subscribe({
        next: (r) => {
          this.report.set(r);
          this.saving.set(false);
          this.snackBar.open('Draft saved successfully', 'OK', { panelClass: 'snack-success' });
        },
        error: (err) => {
          this.snackBar.open(err.error?.error ?? 'Failed to save draft', 'Dismiss', { panelClass: 'snack-error' });
          this.saving.set(false);
        },
      });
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
      .saveReport(this.studyId(), {
        content: this.form.value.content ?? '',
        impression: this.form.value.impression || null,
      })
      .pipe(
        switchMap(() => this.reportService.signReport(this.studyId())),
        catchError((err) => {
          this.snackBar.open(err.error?.error ?? 'Failed to sign report', 'Dismiss', { panelClass: 'snack-error' });
          this.signing.set(false);
          return of(null);
        })
      )
      .subscribe((r) => {
        if (r) {
          this.report.set(r);
          this.form.disable();
          this.signing.set(false);
          this.snackBar.open('Report successfully signed and finalized', 'OK', { panelClass: 'snack-success' });
        }
      });
  }

  submitAddendum(): void {
    const text = this.addendumText().trim();
    if (!text) return;
    this.addingAddendum.set(true);
    this.reportService.addAddendum(this.studyId(), text).subscribe({
      next: (r) => {
        this.report.set(r);
        this.addendumText.set('');
        this.showAddendumForm.set(false);
        this.addingAddendum.set(false);
        this.snackBar.open('Addendum attached to report', 'OK', { panelClass: 'snack-success' });
      },
      error: (err) => {
        this.snackBar.open(err.error?.error ?? 'Failed to add addendum', 'Dismiss', { panelClass: 'snack-error' });
        this.addingAddendum.set(false);
      },
    });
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
