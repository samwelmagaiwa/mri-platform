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
import { switchMap, catchError, of } from 'rxjs';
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
  imports: [CommonModule, ReactiveFormsModule, StatusBadgeComponent, RouterLink],
  templateUrl: './report-editor.component.html',
  styleUrl: './report-editor.component.scss',
})
export class ReportEditorComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly fb = inject(FormBuilder);
  private readonly studyService = inject(StudyService);
  private readonly reportService = inject(ReportService);
  private readonly analysisService = inject(AnalysisService);

  readonly studyId = signal<string>('');
  readonly analysisJob = signal<AnalysisJob | null>(null);
  readonly study = signal<StudyDetail | null>(null);
  readonly report = signal<Report | null>(null);

  readonly loadingStudy = signal(false);
  readonly loadingReport = signal(false);
  readonly saving = signal(false);
  readonly signing = signal(false);
  readonly addingAddendum = signal(false);
  readonly error = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);

  readonly showAddendumForm = signal(false);
  readonly addendumText = signal('');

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

  private loadStudy(id: string): void {
    this.loadingStudy.set(true);
    this.studyService.getStudy(id).subscribe({
      next: (s) => {
        this.study.set(s);
        this.loadingStudy.set(false);
      },
      error: () => {
        this.error.set('Could not load study details.');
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
        // 404 is normal — no report yet
        if (err.status !== 404) {
          this.error.set('Could not load existing report.');
        }
        this.loadingReport.set(false);
      },
    });
  }

  saveDraft(): void {
    this.saving.set(true);
    this.error.set(null);
    this.successMsg.set(null);
    this.reportService
      .saveReport(this.studyId(), {
        content: this.form.value.content ?? '',
        impression: this.form.value.impression || null,
      })
      .subscribe({
        next: (r) => {
          this.report.set(r);
          this.saving.set(false);
          this.successMsg.set('Draft saved.');
          setTimeout(() => this.successMsg.set(null), 3000);
        },
        error: (err) => {
          this.error.set(err.error?.error ?? 'Failed to save draft.');
          this.saving.set(false);
        },
      });
  }

  sign(): void {
    if (!confirm('Sign this report? It will become read-only after signing.')) return;
    this.signing.set(true);
    this.error.set(null);

    // Always save latest content first, then sign
    this.reportService
      .saveReport(this.studyId(), {
        content: this.form.value.content ?? '',
        impression: this.form.value.impression || null,
      })
      .pipe(
        switchMap(() => this.reportService.signReport(this.studyId())),
        catchError((err) => {
          this.error.set(err.error?.error ?? 'Failed to sign report.');
          this.signing.set(false);
          return of(null);
        })
      )
      .subscribe((r) => {
        if (r) {
          this.report.set(r);
          this.form.disable();
          this.signing.set(false);
          this.successMsg.set('Report signed successfully.');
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
        this.successMsg.set('Addendum added.');
        setTimeout(() => this.successMsg.set(null), 3000);
      },
      error: (err) => {
        this.error.set(err.error?.error ?? 'Failed to add addendum.');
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
