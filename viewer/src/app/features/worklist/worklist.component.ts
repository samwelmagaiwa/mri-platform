import {
  Component,
  OnInit,
  OnDestroy,
  inject,
  signal,
  computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import {
  debounceTime,
  distinctUntilChanged,
  Subject,
  takeUntil,
  merge,
  Subscription,
  interval,
} from 'rxjs';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { MatTableModule } from '@angular/material/table';
import { MatPaginatorModule } from '@angular/material/paginator';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { StudyService } from '../../core/services/study.service';
import { StudySummary, StudyWorklist } from '../../core/models/study.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-worklist',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    StatusBadgeComponent,
    MatCardModule,
    MatInputModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    MatMenuModule,
    MatTableModule,
    MatPaginatorModule,
    MatDialogModule,
    MatDividerModule,
    MatToolbarModule,
    MatButtonToggleModule,
    MatProgressBarModule,
  ],
  templateUrl: './worklist.component.html',
  styleUrl: './worklist.component.scss',
})
export class WorklistComponent implements OnInit, OnDestroy {
  private readonly studyService = inject(StudyService);
  private readonly router = inject(Router);
  private readonly snackBar = inject(MatSnackBar);
  private readonly authService = inject(AuthService);
  private readonly destroy$ = new Subject<void>();
  private autoRefreshSub?: Subscription;

  readonly isAdmin = this.authService.isAdmin;
  readonly deletingStudyId = signal<string | null>(null);
  readonly studyToDelete = signal<StudySummary | null>(null);

  // ── Filters ──────────────────────────────────────────────────────────────
  readonly patientFilter    = new FormControl('');
  readonly mrnFilter        = new FormControl('');
  readonly startDateFilter  = new FormControl('');
  readonly endDateFilter    = new FormControl('');
  readonly modalityFilter   = new FormControl('');
  readonly descriptionFilter= new FormControl('');
  readonly accessionFilter  = new FormControl('');
  readonly statusFilter     = signal<string>('');
  readonly showFilters      = signal(false);

  // ── Sort ─────────────────────────────────────────────────────────────────
  readonly sortField = signal<string>('receivedAt');
  readonly sortOrder = signal<'asc' | 'desc'>('desc');

  // ── Data ─────────────────────────────────────────────────────────────────
  readonly loading        = signal(false);
  readonly error          = signal<string | null>(null);
  readonly worklist       = signal<StudyWorklist | null>(null);
  readonly currentPage    = signal(0);
  readonly pageSize       = 25;

  readonly studies       = computed(() => this.worklist()?.content ?? []);
  readonly totalPages    = computed(() => this.worklist()?.totalPages ?? 0);
  readonly totalElements = computed(() => this.worklist()?.totalElements ?? 0);

  // Stat counts derived from current page (for the dashboard cards)
  readonly statReceived = computed(() =>
    this.studies().filter(s => s.status === 'RECEIVED').length);
  readonly statInReview = computed(() =>
    this.studies().filter(s => s.status === 'IN_REVIEW' || s.status === 'ASSIGNED').length);
  readonly statAIPending = computed(() =>
    this.studies().filter(s => s.status === 'ANALYSIS_PENDING' || s.status === 'PENDING_REVIEW').length);
  readonly statReported = computed(() =>
    this.studies().filter(s => s.status === 'REPORTED').length);

  readonly rangeLabel = computed(() => {
    const total = this.totalElements();
    if (total === 0) return '0 of 0';
    const start = this.currentPage() * this.pageSize + 1;
    const end   = Math.min((this.currentPage() + 1) * this.pageSize, total);
    return `${start}–${end} of ${total}`;
  });

  readonly statusOptions = [
    { value: '',                label: 'All Statuses' },
    { value: 'RECEIVED',        label: 'Received' },
    { value: 'ASSIGNED',        label: 'Assigned' },
    { value: 'IN_REVIEW',       label: 'In Review' },
    { value: 'ANALYSIS_PENDING',label: 'AI Pending' },
    { value: 'PENDING_REVIEW',  label: 'Pending Review' },
    { value: 'REPORTED',        label: 'Reported' },
    { value: 'FAILED',          label: 'Failed' },
  ];

  readonly modalityOptions = [
    { value: '', label: 'All' },
    { value: 'MR', label: 'MR' },
    { value: 'CT', label: 'CT' },
    { value: 'PT', label: 'PT' },
    { value: 'US', label: 'US' },
  ];

  // Columns shown in mat-table
  readonly displayedColumns = [
    'patient', 'mrn', 'studyDate', 'modality',
    'description', 'instances', 'status', 'actions',
  ];

  ngOnInit(): void {
    merge(
      this.patientFilter.valueChanges,
      this.mrnFilter.valueChanges,
      this.descriptionFilter.valueChanges,
      this.accessionFilter.valueChanges,
      this.modalityFilter.valueChanges,
      this.startDateFilter.valueChanges,
      this.endDateFilter.valueChanges,
    )
      .pipe(debounceTime(350), distinctUntilChanged(), takeUntil(this.destroy$))
      .subscribe(() => { this.currentPage.set(0); this.load(); });

    this.load();
  }

  ngOnDestroy(): void {
    this.stopAutoRefresh();
    this.destroy$.next();
    this.destroy$.complete();
  }

  load(silent = false): void {
    if (!silent) this.loading.set(true);
    this.error.set(null);

    const queryParts = [
      this.patientFilter.value?.trim(),
      this.mrnFilter.value?.trim(),
      this.descriptionFilter.value?.trim(),
      this.accessionFilter.value?.trim(),
    ].filter(Boolean);

    const q        = queryParts.length > 0 ? queryParts.join(' ') : undefined;
    const modality = this.modalityFilter.value?.trim() || undefined;
    const status   = this.statusFilter() || undefined;
    const sort     = `${this.sortField()},${this.sortOrder()}`;

    this.studyService
      .getWorklist({ q, status, modality, page: this.currentPage(), size: this.pageSize, sort })
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data) => {
          this.worklist.set(data);
          this.loading.set(false);
          this.checkAutoRefresh(data);
        },
        error: () => {
          if (!silent) {
            this.error.set('Failed to load studies.');
            this.snackBar.open('Failed to load studies from server', 'Dismiss', { panelClass: 'snack-error' });
            this.loading.set(false);
          }
        },
      });
  }

  private checkAutoRefresh(data: StudyWorklist): void {
    const hasPending = (data.content ?? []).some(s => s.status === 'PROCESSING' || !s.studyInstanceUid);
    if (hasPending) {
      if (!this.autoRefreshSub) {
        this.autoRefreshSub = interval(5000)
          .pipe(takeUntil(this.destroy$))
          .subscribe(() => this.load(true));
      }
    } else {
      this.stopAutoRefresh();
    }
  }

  private stopAutoRefresh(): void {
    this.autoRefreshSub?.unsubscribe();
    this.autoRefreshSub = undefined;
  }

  resetFilters(): void {
    this.patientFilter.setValue('', { emitEvent: false });
    this.mrnFilter.setValue('', { emitEvent: false });
    this.startDateFilter.setValue('', { emitEvent: false });
    this.endDateFilter.setValue('', { emitEvent: false });
    this.modalityFilter.setValue('', { emitEvent: false });
    this.descriptionFilter.setValue('', { emitEvent: false });
    this.accessionFilter.setValue('', { emitEvent: false });
    this.statusFilter.set('');
    this.currentPage.set(0);
    this.load();
  }

  toggleSort(field: string): void {
    if (this.sortField() === field) {
      this.sortOrder.update(o => o === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortField.set(field);
      this.sortOrder.set('asc');
    }
    this.load();
  }

  onStatusChange(value: string): void {
    this.statusFilter.set(value);
    this.currentPage.set(0);
    this.load();
  }

  goToPage(page: number): void {
    if (page >= 0 && page < this.totalPages()) {
      this.currentPage.set(page);
      this.load();
    }
  }

  openStudy(study: StudySummary): void  { this.router.navigate(['/report', study.id]); }
  openDetails(study: StudySummary): void { this.router.navigate(['/study', study.id]); }

  /** Number of filters set in the filter panel (shown as a badge on its button). */
  activeFilterCount(): number {
    return [this.mrnFilter.value, this.startDateFilter.value, this.endDateFilter.value, this.modalityFilter.value]
      .filter(v => !!v).length;
  }

  initials(name: string | null): string {
    const parts = (name || '').replace(/\^/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return ((parts[0][0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  openViewer(study: StudySummary): void { this.router.navigate(['/viewer', study.id]); }
  openTags(study: StudySummary): void   { this.router.navigate(['/study', study.id, 'tags']); }

  confirmDelete(study: StudySummary): void { this.studyToDelete.set(study); }
  cancelDelete(): void                     { this.studyToDelete.set(null); }

  executeDelete(): void {
    const study = this.studyToDelete();
    if (!study) return;

    this.deletingStudyId.set(study.id);
    this.studyService.deleteStudy(study.id)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.snackBar.open(`Study for ${study.patientName || 'patient'} permanently deleted.`, 'OK', { panelClass: 'snack-success' });
          this.deletingStudyId.set(null);
          this.studyToDelete.set(null);
          this.load();
        },
        error: (err) => {
          const msg = err?.error?.message || 'Failed to delete study';
          this.snackBar.open(msg, 'Dismiss', { panelClass: 'snack-error' });
          this.deletingStudyId.set(null);
          this.studyToDelete.set(null);
        },
      });
  }

  trackById(_: number, s: StudySummary): string { return s.id; }

  formatDate(dateStr: string | null): string {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  sortIcon(field: string): string {
    if (this.sortField() !== field) return 'unfold_more';
    return this.sortOrder() === 'asc' ? 'arrow_upward' : 'arrow_downward';
  }
}
