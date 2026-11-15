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
import {
  NbCardModule,
  NbInputModule,
  NbFormFieldModule,
  NbIconModule,
  NbSelectModule,
  NbButtonModule,
  NbSpinnerModule,
  NbTooltipModule,
  NbToastrService,
} from '@nebular/theme';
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
    NbCardModule,
    NbInputModule,
    NbFormFieldModule,
    NbIconModule,
    NbSelectModule,
    NbButtonModule,
    NbSpinnerModule,
    NbTooltipModule,
  ],
  templateUrl: './worklist.component.html',
  styleUrl: './worklist.component.scss',
})
export class WorklistComponent implements OnInit, OnDestroy {
  private readonly studyService = inject(StudyService);
  private readonly router = inject(Router);
  private readonly toastr = inject(NbToastrService);
  private readonly authService = inject(AuthService);
  private readonly destroy$ = new Subject<void>();
  private autoRefreshSub?: Subscription;

  readonly isAdmin = this.authService.isAdmin;
  readonly deletingStudyId = signal<string | null>(null);
  readonly studyToDelete = signal<StudySummary | null>(null);
  readonly activeActionStudyId = signal<string | null>(null);

  // ── OHIF-Style Column Filters ──────────────────────────────────────────────
  readonly patientFilter = new FormControl('');
  readonly mrnFilter = new FormControl('');
  readonly startDateFilter = new FormControl('');
  readonly endDateFilter = new FormControl('');
  readonly modalityFilter = new FormControl('');
  readonly descriptionFilter = new FormControl('');
  readonly accessionFilter = new FormControl('');
  readonly statusFilter = signal<string>('');

  // ── Sort State ─────────────────────────────────────────────────────────────
  readonly sortField = signal<string>('receivedAt');
  readonly sortOrder = signal<'asc' | 'desc'>('desc');

  // ── Column Visibility State (Matches OHIF 'View ▾' menu) ─────────────────
  readonly isViewMenuOpen = signal(false);
  readonly visibleColumns = signal<{
    patient: boolean;
    mrn: boolean;
    studyDate: boolean;
    modalities: boolean;
    description: boolean;
    status: boolean;
    accession: boolean;
    instances: boolean;
  }>({
    patient: true,
    mrn: true,
    studyDate: true,
    modalities: true,
    description: true,
    status: true,
    accession: true,
    instances: true,
  });

  toggleViewMenu(): void {
    this.isViewMenuOpen.update((v) => !v);
  }

  toggleColumn(col: 'patient' | 'mrn' | 'studyDate' | 'modalities' | 'description' | 'status' | 'accession' | 'instances'): void {
    this.visibleColumns.update((cols) => ({
      ...cols,
      [col]: !cols[col],
    }));
  }

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly worklist = signal<StudyWorklist | null>(null);

  readonly currentPage = signal(0);
  readonly pageSize = 25;

  readonly studies = computed(() => this.worklist()?.content ?? []);
  readonly totalPages = computed(() => this.worklist()?.totalPages ?? 0);
  readonly totalElements = computed(() => this.worklist()?.totalElements ?? 0);

  readonly rangeLabel = computed(() => {
    const total = this.totalElements();
    if (total === 0) return '0 of 0';
    const start = this.currentPage() * this.pageSize + 1;
    const end = Math.min((this.currentPage() + 1) * this.pageSize, total);
    return `${start}-${end} of ${total}`;
  });

  readonly statusOptions: { value: string; label: string }[] = [
    { value: '', label: 'All Statuses' },
    { value: 'RECEIVED', label: 'Received' },
    { value: 'ASSIGNED', label: 'Assigned' },
    { value: 'IN_REVIEW', label: 'In Review' },
    { value: 'ANALYSIS_PENDING', label: 'AI Pending' },
    { value: 'PENDING_REVIEW', label: 'Pending Review' },
    { value: 'REPORTED', label: 'Reported' },
    { value: 'FAILED', label: 'Failed' },
  ];

  readonly modalityOptions: { value: string; label: string }[] = [
    { value: '', label: 'All' },
    { value: 'MR', label: 'MR' },
    { value: 'CT', label: 'CT' },
    { value: 'PT', label: 'PT' },
    { value: 'US', label: 'US' },
  ];

  ngOnInit(): void {
    // Listen to all column filter changes with debounce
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
      .subscribe(() => {
        this.currentPage.set(0);
        this.load();
      });

    this.load();
  }

  ngOnDestroy(): void {
    this.stopAutoRefresh();
    this.destroy$.next();
    this.destroy$.complete();
  }

  load(silent = false): void {
    if (!silent) {
      this.loading.set(true);
    }
    this.error.set(null);

    // Combine column text filters into query string q
    const queryParts = [
      this.patientFilter.value?.trim(),
      this.mrnFilter.value?.trim(),
      this.descriptionFilter.value?.trim(),
      this.accessionFilter.value?.trim(),
    ].filter(Boolean);

    const q = queryParts.length > 0 ? queryParts.join(' ') : undefined;
    const modality = this.modalityFilter.value?.trim() || undefined;
    const status = this.statusFilter() || undefined;
    const sort = `${this.sortField()},${this.sortOrder()}`;

    this.studyService
      .getWorklist({
        q,
        status,
        modality,
        page: this.currentPage(),
        size: this.pageSize,
        sort,
      })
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
            this.toastr.danger('Failed to load studies from server', 'PACS Error');
            this.loading.set(false);
          }
        },
      });
  }

  private checkAutoRefresh(data: StudyWorklist): void {
    const hasPendingRetrieval = (data.content ?? []).some(
      (s) => s.status === 'PROCESSING' || !s.studyInstanceUid
    );

    if (hasPendingRetrieval) {
      if (!this.autoRefreshSub) {
        this.autoRefreshSub = interval(5000)
          .pipe(takeUntil(this.destroy$))
          .subscribe(() => {
            this.load(true);
          });
      }
    } else {
      this.stopAutoRefresh();
    }
  }

  private stopAutoRefresh(): void {
    if (this.autoRefreshSub) {
      this.autoRefreshSub.unsubscribe();
      this.autoRefreshSub = undefined;
    }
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
      this.sortOrder.update((o) => (o === 'asc' ? 'desc' : 'asc'));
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

  openStudy(study: StudySummary): void {
    this.router.navigate(['/report', study.id]);
  }

  openViewer(study: StudySummary): void {
    this.activeActionStudyId.set(null);
    this.router.navigate(['/viewer', study.id]);
  }

  openTags(study: StudySummary): void {
    this.activeActionStudyId.set(null);
    this.router.navigate(['/study', study.id, 'tags']);
  }

  toggleActionMenu(studyId: string, event: Event): void {
    event.stopPropagation();
    this.activeActionStudyId.update((current) => (current === studyId ? null : studyId));
  }

  closeActionMenu(): void {
    this.activeActionStudyId.set(null);
  }

  confirmDelete(study: StudySummary): void {
    this.activeActionStudyId.set(null);
    this.studyToDelete.set(study);
  }

  cancelDelete(): void {
    this.studyToDelete.set(null);
  }

  executeDelete(): void {
    const study = this.studyToDelete();
    if (!study) return;

    this.deletingStudyId.set(study.id);
    this.studyService.deleteStudy(study.id)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: () => {
          this.toastr.success(
            `Study for ${study.patientName || 'patient'} and all associated DICOM images were permanently deleted.`,
            'Study Deleted'
          );
          this.deletingStudyId.set(null);
          this.studyToDelete.set(null);
          this.load();
        },
        error: (err) => {
          const msg = err?.error?.message || err?.message || 'Failed to delete study';
          this.toastr.danger(msg, 'Delete Failed');
          this.deletingStudyId.set(null);
          this.studyToDelete.set(null);
        }
      });
  }

  trackById(_: number, s: StudySummary): string {
    return s.id;
  }

  formatDate(dateStr: string | null): string {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }
}
