import { Component, OnDestroy, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ResearchExportRequest, ResearchExportStatus } from '../../core/models/study.model';
import { ResearchExportService } from '../../core/services/study.service';
import { ReportOutputService } from '../../core/services/report-output.service';
import { AuthService } from '../../core/auth/auth.service';

/** Matches ResearchExportLimits.MAX_STUDIES in the API. */
const MAX_STUDIES = 500;

type ViewMode = 'mine' | 'pending' | 'all';

/**
 * Research data export: request a de-identified dataset for a list of studies,
 * administrator approval, and download of the finished ZIP.
 */
@Component({
    selector: 'app-research-export',
    imports: [
        CommonModule, ReactiveFormsModule,
        MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule,
        MatToolbarModule, MatButtonToggleModule, MatTooltipModule,
    ],
    templateUrl: './research-export.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './research-export.component.scss'
})
export class ResearchExportComponent implements OnInit, OnDestroy {
  private readonly svc = inject(ResearchExportService);
  private readonly output = inject(ReportOutputService);
  private readonly snack = inject(MatSnackBar);
  private readonly fb = inject(FormBuilder);
  readonly auth = inject(AuthService);

  readonly requests = signal<ResearchExportRequest[]>([]);
  readonly loading = signal(false);
  readonly submitting = signal(false);
  readonly viewMode = signal<ViewMode>('mine');
  readonly maxStudies = MAX_STUDIES;

  readonly form = this.fb.nonNullable.group({
    title:    ['', [Validators.required, Validators.maxLength(160)]],
    purpose:  ['', [Validators.required, Validators.maxLength(4000)]],
    criteria: ['', Validators.maxLength(2000)],
    studies:  ['', Validators.required],
  });

  /** Study references typed by the user, one per line or comma-separated. */
  readonly studyRefs = signal<string[]>([]);
  readonly tooManyStudies = computed(() => this.studyRefs().length > MAX_STUDIES);

  /** Poll while an export is running so the card turns EXPORTED without a manual refresh. */
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  ngOnInit(): void {
    this.form.controls.studies.valueChanges.subscribe(v => this.studyRefs.set(parseRefs(v)));
    this.load();
  }

  ngOnDestroy(): void {
    this.stopPolling();
  }

  load(): void {
    this.loading.set(true);
    const obs = this.viewMode() === 'pending' ? this.svc.listPending()
      : this.viewMode() === 'all' ? this.svc.listAll()
      : this.svc.listMine();
    obs.subscribe({
      next: (r) => {
        this.requests.set(r);
        this.loading.set(false);
        this.updatePolling();
      },
      error: (e: HttpErrorResponse) => {
        this.loading.set(false);
        this.snack.open(message(e, 'Could not load requests'), 'Dismiss', { duration: 4000 });
      },
    });
  }

  onModeChange(mode: ViewMode): void {
    this.viewMode.set(mode);
    this.load();
  }

  submit(): void {
    if (this.form.invalid || this.tooManyStudies()) {
      this.form.markAllAsTouched();
      return;
    }
    this.submitting.set(true);
    const v = this.form.getRawValue();
    this.svc.submit({ title: v.title.trim(), purpose: v.purpose.trim(), criteria: v.criteria.trim(),
                      studies: this.studyRefs() }).subscribe({
      next: () => {
        this.snack.open('Export request submitted for approval', undefined, { duration: 2500 });
        this.form.reset();
        this.submitting.set(false);
        if (this.viewMode() !== 'mine') this.viewMode.set('mine');
        this.load();
      },
      error: (e: HttpErrorResponse) => {
        this.snack.open(message(e, 'Submit failed'), 'Dismiss', { duration: 8000 });
        this.submitting.set(false);
      },
    });
  }

  review(r: ResearchExportRequest, approve: boolean): void {
    const comment = approve
      ? prompt(`Approve "${r.title}" and start exporting ${r.studyCount} studies?\nOptional note to the requester:`)
      : prompt('Reason for rejection (shown to the requester):');
    if (comment === null) return;   // cancelled
    this.svc.review(r.id, approve, comment).subscribe({
      next: () => {
        this.snack.open(approve ? 'Approved — export started' : 'Request rejected', undefined, { duration: 2500 });
        this.load();
      },
      error: (e: HttpErrorResponse) => this.snack.open(message(e, 'Review failed'), 'Dismiss', { duration: 4000 }),
    });
  }

  retry(r: ResearchExportRequest): void {
    this.svc.retry(r.id).subscribe({
      next: () => { this.snack.open('Export restarted', undefined, { duration: 2000 }); this.load(); },
      error: (e: HttpErrorResponse) => this.snack.open(message(e, 'Retry failed'), 'Dismiss', { duration: 4000 }),
    });
  }

  download(r: ResearchExportRequest): void {
    this.output.followTicket(this.svc.downloadTicket(r.id), 'Preparing dataset download…');
  }

  /** Requesters download from "My requests"; admins from any view (the API enforces this too). */
  canDownload(r: ResearchExportRequest): boolean {
    return r.status === 'EXPORTED' && (this.auth.isAdmin() || this.viewMode() === 'mine');
  }

  statusClass(s: ResearchExportStatus): string {
    return ({
      PENDING: 'pill-orange', APPROVED: 'pill-blue', EXPORTING: 'pill-blue',
      EXPORTED: 'pill-green', REJECTED: 'pill-grey', FAILED: 'pill-red',
    } as Record<ResearchExportStatus, string>)[s] ?? 'pill-grey';
  }

  formatDate(d: string | null): string {
    return d ? new Date(d).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  }

  formatSize(bytes: number | null): string {
    if (bytes == null) return '—';
    const units = ['B', 'KB', 'MB', 'GB'];
    let v = bytes;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  private updatePolling(): void {
    const running = this.requests().some(r => r.status === 'EXPORTING' || r.status === 'APPROVED');
    if (running && !this.pollTimer) {
      this.pollTimer = setInterval(() => this.load(), 10_000);
    } else if (!running) {
      this.stopPolling();
    }
  }

  private stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

function parseRefs(text: string): string[] {
  return [...new Set((text ?? '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean))];
}

function message(e: HttpErrorResponse, fallback: string): string {
  return (typeof e.error === 'object' && e.error && (e.error.message || e.error.detail)) || fallback;
}
