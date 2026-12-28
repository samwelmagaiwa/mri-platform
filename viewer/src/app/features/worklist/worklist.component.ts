import {
  AfterViewInit,
  Component,
  OnInit,
  OnDestroy,
  TemplateRef,
  ViewChild,
  inject,
  signal,
  computed,
  ChangeDetectionStrategy
} from '@angular/core';
import { trigger, transition, style, animate } from '@angular/animations';
import { CommonModule } from '@angular/common';
import { Router, ActivatedRoute } from '@angular/router';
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
import { MatChipsModule } from '@angular/material/chips';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';
import { MatSelectModule } from '@angular/material/select';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { MatTableModule } from '@angular/material/table';
import { MatPaginatorModule } from '@angular/material/paginator';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { MatDividerModule } from '@angular/material/divider';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { StudyService } from '../../core/services/study.service';
import { HisWorklistStateService } from '../../core/services/his-worklist-state.service';
import { ToolbarSlotService } from '../../core/services/toolbar-slot.service';
import { HisWorklistItem, HisWorklistPage, StudySummary, StudyPriority, StudyWorklist } from '../../core/models/study.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';
import { AuthService } from '../../core/auth/auth.service';
import { hasAccess } from '../../core/auth/feature-access';
import { ReportOutputService } from '../../core/services/report-output.service';
import { WorklistEventsService } from '../../core/services/worklist-events.service';
import { BurnDiscDialogComponent, BurnDiscData } from '../disc-burn/burn-disc-dialog.component';
import { HisOrderDetailDialogComponent } from './his-order-detail-dialog.component';

/** 'his' = Jeeva radiology orders; 'pacs' = studies the scanners stored in Orthanc. */
type WorklistSource = 'pacs' | 'his';

/** Query-param value that opens the PACS studies tab. */
const STUDIES_VIEW = 'studies';

@Component({
    selector: 'app-worklist',
    animations: [
        trigger('filterSlide', [
            transition(':enter', [
                style({ opacity: 0, transform: 'translateY(-8px)' }),
                animate('180ms ease-out', style({ opacity: 1, transform: 'translateY(0)' })),
            ]),
            transition(':leave', [
                animate('140ms ease-in', style({ opacity: 0, transform: 'translateY(-8px)' })),
            ]),
        ]),
    ],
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
        MatChipsModule,
        MatDatepickerModule,
        MatNativeDateModule,
    ],
    templateUrl: './worklist.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './worklist.component.scss'
})
export class WorklistComponent implements OnInit, AfterViewInit, OnDestroy {
  private readonly studyService = inject(StudyService);
  private readonly hisState    = inject(HisWorklistStateService);
  private readonly toolbarSlot  = inject(ToolbarSlotService);

  @ViewChild('wlToolbar') private wlToolbarTmpl?: TemplateRef<unknown>;
  private readonly router = inject(Router);
  private readonly snackBar = inject(MatSnackBar);
  // CDK Clipboard also works over plain HTTP (navigator.clipboard needs HTTPS or localhost).
  private readonly clipboard = inject(Clipboard);
  private readonly authService = inject(AuthService);
  private readonly destroy$ = new Subject<void>();
  private autoRefreshSub?: Subscription;
  private readonly worklistEvents = inject(WorklistEventsService);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly dialog = inject(MatDialog);

  readonly isAdmin = this.authService.isAdmin;
  readonly canDownloadDicom = this.authService.canDownloadDicom;
  readonly canEditReport = computed(() => hasAccess(this.authService.currentUser()?.roles, 'report_editor'));
  readonly canSetPriority = computed(() => hasAccess(this.authService.currentUser()?.roles, 'study_triage'));
  private readonly reportOutput = inject(ReportOutputService);
  readonly deletingStudyId = signal<string | null>(null);
  readonly studyToDelete = signal<StudySummary | null>(null);

  // ── Filters ──────────────────────────────────────────────────────────────
  readonly globalFilter     = new FormControl('');
  readonly patientFilter    = new FormControl('');
  readonly mrnFilter        = new FormControl('');
  readonly startDateFilter  = new FormControl('');
  readonly endDateFilter    = new FormControl('');
  readonly modalityFilter   = new FormControl('');
  readonly descriptionFilter= new FormControl('');
  readonly accessionFilter  = new FormControl('');
  readonly statusFilter     = signal<string>('');
  readonly priorityFilter   = signal<string>('');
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
    { value: 'IN_PROGRESS',     label: 'Scanning' },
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
    'priority', 'patient', 'mrn', 'studyDate', 'modality',
    'description', 'instances', 'status', 'actions',
  ];

  readonly priorityOptions = [
    { value: '', label: 'All Priorities' },
    { value: 'STAT', label: 'STAT' },
    { value: 'URGENT', label: 'Urgent' },
    { value: 'ROUTINE', label: 'Routine' },
  ];

  // ── HIS (Jeeva) live data source ──────────────────────────────────────────
  readonly dataSource        = signal<WorklistSource>('his');
  readonly hisItems          = signal<HisWorklistItem[]>([]);
  readonly hisLoading        = signal(false);
  readonly hisError          = signal<string | null>(null);
  readonly hisStatusFilter   = signal<string>('');
  readonly hisModalityFilter = signal<string>('');
  readonly hisDate           = signal<string>(new Date().toISOString().slice(0, 10));
  readonly today             = new Date().toISOString().slice(0, 10);
  readonly maxDate           = new Date();
  readonly hisDateObj        = computed(() => {
    const s = this.hisDate();
    return s ? new Date(s + 'T00:00:00') : null;
  });

  readonly pacsDate          = signal<string>('');
  readonly pacsDateObj       = computed(() => {
    const s = this.pacsDate();
    return s ? new Date(s + 'T00:00:00') : null;
  });

  readonly hisFilteredItems = computed(() => {
    const statusF   = this.hisStatusFilter();
    const modalityF = this.hisModalityFilter();
    const textF     = (this.globalFilter.value ?? '').trim().toLowerCase();
    const codes     = modalityF ? modalityF.split(',') : [];
    return this.hisItems().filter(i => {
      if (statusF && i.orderStatus !== statusF) return false;
      if (codes.length && !codes.includes(i.modality)) return false;
      if (textF && !`${i.patientName} ${i.medicalRecordNumber} ${i.orderNumber} ${i.registrationNumber}`.toLowerCase().includes(textF)) return false;
      return true;
    });
  });

  readonly hisStat = computed(() => {
    const items = this.hisItems();
    return {
      total:              items.length,
      pending:            items.filter(i => i.orderStatus === 'P').length,
      accepted:           items.filter(i => i.orderStatus === 'A').length,
      reportedOrVerified: items.filter(i => i.orderStatus === 'R' || i.orderStatus === 'V').length,
      cancelled:          items.filter(i => i.orderStatus === 'C').length,
    };
  });

  readonly hisStatusOptions = [
    { value: '', label: 'All' },
    { value: 'P', label: 'Pending' },
    { value: 'A', label: 'Accepted' },
    { value: 'R', label: 'Reported' },
    { value: 'V', label: 'Verified' },
    { value: 'C', label: 'Cancelled' },
  ];

  copyOrderNumber(orderNumber: string): void {
    this.#copy(orderNumber, `Order: ${orderNumber}`);
  }

  copyMrn(mrn: string): void {
    this.#copy(mrn, `MRN: ${mrn}`);
  }

  copyPatientName(name: string): void {
    this.#copy(name, `Name: ${name}`);
  }

  #copy(text: string, label: string): void {
    this.snackBar.open(this.clipboard.copy(text) ? `Copied ${label}` : 'Copy not available in this browser',
      undefined, { duration: 1800 });
  }

  filterHisByMrn(mrn: string): void {
    this.globalFilter.setValue(mrn);
  }

  ngOnInit(): void {
    // Refresh to today each activation so a tab open overnight loads the right date.
    this.hisDate.set(new Date().toISOString().slice(0, 10));

    merge(
      this.globalFilter.valueChanges,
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

    this.connectSse();

    // Drive modality filter from shell nav query params
    this.activatedRoute.queryParams
      .pipe(takeUntil(this.destroy$))
      .subscribe(params => {
        const modality = params['modality'] ?? '';
        this.modalityFilter.setValue(modality, { emitEvent: false });
        this.hisModalityFilter.set(modality);
        this.currentPage.set(0);

        const source: WorklistSource = params['view'] === STUDIES_VIEW ? 'pacs' : 'his';
        const switched = source !== this.dataSource();
        this.dataSource.set(source);
        if (source === 'pacs') {
          this.load();
        } else if (switched) {
          this.hisStatusFilter.set('');
          this.loadHis(this.hisDate());
        }
      });

    // Auto-load HIS orders on page open (no button click required)
    this.loadHis(this.hisDate());
  }

  ngAfterViewInit(): void {
    if (this.wlToolbarTmpl) this.toolbarSlot.content.set(this.wlToolbarTmpl);
  }

  ngOnDestroy(): void {
    this.toolbarSlot.content.set(null);
    this.stopAutoRefresh();
    this.destroy$.next();
    this.destroy$.complete();
  }

  /** Live updates (new studies, priority/status changes); reconnects on its own. */
  private connectSse(): void {
    this.worklistEvents.events()
      .pipe(takeUntil(this.destroy$))
      .subscribe((event) => {
        if (event.type !== 'worklist-updated') return;
        this.load(true);
        if (!this.priorityFilter()) {
          this.snackBar.open('Worklist updated', undefined, { duration: 1500 });
        }
      });
  }

  load(silent = false): void {
    if (!silent) this.loading.set(true);
    this.error.set(null);

    const queryParts = [
      this.globalFilter.value?.trim(),
      this.patientFilter.value?.trim(),
      this.mrnFilter.value?.trim(),
      this.descriptionFilter.value?.trim(),
      this.accessionFilter.value?.trim(),
    ].filter(Boolean);

    const q        = queryParts.length > 0 ? queryParts.join(' ') : undefined;
    const modality = this.modalityFilter.value?.trim() || undefined;
    const status   = this.statusFilter() || undefined;
    const priority = this.priorityFilter() || undefined;
    const sort     = `${this.sortField()},${this.sortOrder()}`;

    this.studyService
      .getWorklist({
          q, status, modality, priority,
          fromDate: this.startDateFilter.value || undefined,
          toDate: this.endDateFilter.value || undefined,
          page: this.currentPage(), size: this.pageSize, sort,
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
            this.snackBar.open('Failed to load studies from server', 'Dismiss', { panelClass: 'snack-error' });
            this.loading.set(false);
          }
        },
      });
  }

  private checkAutoRefresh(data: StudyWorklist): void {
    const hasPending = (data.content ?? []).some(s => s.status === 'PROCESSING' || s.status === 'IN_PROGRESS' || !s.studyInstanceUid);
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

  onPriorityChange(value: string): void {
    this.priorityFilter.set(value);
    this.currentPage.set(0);
    this.load();
  }

  setPriority(study: StudySummary, priority: StudyPriority, event: Event): void {
    event.stopPropagation();
    this.studyService.setPriority(study.id, priority).subscribe({
      next: (updated) => {
        this.snackBar.open(`Priority set to ${priority}`, undefined, { duration: 2000 });
        this.load(true);
      },
      error: () => this.snackBar.open('Failed to set priority', 'Dismiss', { duration: 3000 }),
    });
  }

  sendStudy(study: StudySummary, nodeName: string): void {
    this.studyService.sendStudy(study.id, nodeName).subscribe({
      next: () => this.snackBar.open(`Sending to ${nodeName}…`, undefined, { duration: 3000 }),
      error: () => this.snackBar.open('C-STORE failed', 'Dismiss', { duration: 3000 }),
    });
  }

  downloadPdf(study: StudySummary, event: Event): void {
    event.stopPropagation();
    this.reportOutput.downloadPdf(study.id);
  }

  printPdf(study: StudySummary, event: Event): void {
    event.stopPropagation();
    this.reportOutput.printPdf(study.id);
  }

  downloadDicom(study: StudySummary, format: 'ARCHIVE' | 'DICOMDIR', event: Event): void {
    event.stopPropagation();
    this.reportOutput.downloadStudy(study.id, format);
  }

  /** "Burn to CD/DVD": burns the study to a patient CD/DVD on the server's drive (dialog follows the job). */
  burnDisc(study: StudySummary): void {
    const label = [study.patientName?.replace(/\^/g, ' '), study.patientId].filter(Boolean).join(' · ');
    this.dialog.open<BurnDiscDialogComponent, BurnDiscData>(BurnDiscDialogComponent, {
      width: '600px', maxWidth: '95vw', autoFocus: false,
      data: { studyId: study.id, patientLabel: label || undefined },
    });
  }

  priorityClass(priority: string): string {
    switch (priority) {
      case 'STAT': return 'priority-stat';
      case 'URGENT': return 'priority-urgent';
      default: return 'priority-routine';
    }
  }

  goToPage(page: number): void {
    if (page >= 0 && page < this.totalPages()) {
      this.currentPage.set(page);
      this.load();
    }
  }

  openStudy(study: StudySummary): void  { this.router.navigate(['/report', study.id]); }
  openDetails(study: StudySummary): void { this.router.navigate(['/study', study.id]); }

  openHisDetail(item: HisWorklistItem): void {
    this.dialog.open(HisOrderDetailDialogComponent, {
      data: item,
      width: '900px',
      maxWidth: '98vw',
      panelClass: 'his-detail-dialog',
    });
  }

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

  onHisDateChange(date: Date | null): void {
    const value = date ? date.toISOString().slice(0, 10) : '';
    this.hisDate.set(value);
    this.loadHis(value || undefined);
  }

  onPacsDateChange(date: Date | null): void {
    const value = date ? date.toISOString().slice(0, 10) : '';
    this.pacsDate.set(value);
    this.startDateFilter.setValue(value);
    this.endDateFilter.setValue(value);
  }

  loadHis(date?: string): void {
    this.hisLoading.set(true);
    this.hisError.set(null);
    this.studyService.getHisWorklist(date)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (data: HisWorklistPage) => {
          this.hisItems.set(data.content);
          this.hisState.items.set(data.content);
          this.hisLoading.set(false);
          if (!data.hisAvailable) {
            this.hisError.set('HIS connection not configured. Set HIS_SOURCE=jeeva in .env to enable.');
          }
        },
        error: () => {
          this.hisError.set('Failed to load HIS orders.');
          this.hisLoading.set(false);
        },
      });
  }

  /**
   * Shows HIS orders or the studies stored in the PACS. The choice lives in the URL
   * (?view=studies) so a reload or a shared link opens the same tab; the queryParams
   * subscription in ngOnInit does the switching and loading.
   */
  switchSource(src: WorklistSource): void {
    if (src === this.dataSource()) return;
    this.router.navigate([], {
      relativeTo: this.activatedRoute,
      queryParams: { view: src === 'pacs' ? STUDIES_VIEW : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  hisStatusPillClass(status: string): string {
    switch (status) {
      case 'P': return 'his-pending';
      case 'A': return 'his-accepted';
      case 'R': return 'his-reported';
      case 'V': return 'his-verified';
      case 'C': return 'his-cancelled';
      default:  return '';
    }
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
