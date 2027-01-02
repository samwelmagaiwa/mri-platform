import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, OnInit, computed, effect, inject, signal, untracked, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { HttpErrorResponse } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Dialog } from '@angular/cdk/dialog';
import { CdkDragDrop, DragDropModule } from '@angular/cdk/drag-drop';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { Subject, debounceTime, firstValueFrom, interval } from 'rxjs';
import type { Department, HisWorklistItem, HisWorklistPage, ReportTemplate, StudyDetail, StudySummary } from '@mri/core/models/study.model';
import type { Report } from '@mri/core/models/report.model';
import { DepartmentService, ReportTemplateService, StudyService } from '@mri/core/services/study.service';
import { ReportService } from '@mri/core/services/report.service';
import { ReportLockSession } from '@mri/core/services/report-lock.session';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { UpdateService } from '../core/update.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { DicomWebService } from '../core/dicomweb.service';
import { I18nService } from '../core/i18n/i18n.service';
import { PrefsService } from '../core/prefs.service';
import { TPipe } from '../core/i18n/t.pipe';
import type { TranslationKey } from '../core/i18n/en';
import { MenuService } from '../ui/menu.service';
import { MessageService } from '../ui/messages.service';
import { IconComponent } from '../ui/icon.component';
import { TitlebarComponent } from '../ui/titlebar.component';
import { MenuItem } from '../ui/menu.model';
import { ExamCommands, ExamMenuContext, IMPORT_ROLES } from './exam-commands.service';
import { WorklistConfigDialogComponent, WorklistConfigDialogData, WorklistConfigResult } from './worklist-config-dialog.component';
import { ConfigButton, ConfigFilter, DEFAULT_WORKLIST_CONFIG, dateRange, rollDates, sameConfig, sanitizeWorklistConfig } from './worklist-config';
import { ReportAuthoring } from './report-authoring.service';
import { applyTemplateTo, expandMacro, forModality, insertAt, templateModality, unfilledPlaceholders } from './report-composer';
import { CdrTabComponent } from './cdr-tab.component';
import { BackupTabComponent } from '../backup/backup-tab.component';
import { PreferencesDialogComponent } from '../ui/preferences-dialog.component';
import { RetrieveDialogComponent } from '../dicom-servers/retrieve-dialog.component';
import { DicomServersApi } from '../dicom-servers/dicom-servers.api';
import { RemoteExams, RetrieveFailed } from './remote-exams.service';
import { RemotePlan, isAway, mergeRows, planRemote, remoteMatches } from './remote-exams';
import { ageLabel } from '../core/dicom-json';
import { apiError } from '../core/api-error';
import { SortSpec, WorklistApi, WorklistQuery } from './worklist-api.service';
import { ORDER_CHUNK_DAYS, ORDER_FIRST_DAYS, DayStretch, dayCount, dayStretches, missingDays, orderQuery } from './order-range';
import { byPatientName, hasHisReport } from './his-orders';
import { HisReportDialogComponent, HisReportDialogData } from './his-report-dialog.component';
import { allPages } from '../core/all-pages';
import { AskedDates, emptyNote, failureReason } from './list-messages';
import { SectionId, moveSection, sanitizeSectionOrder } from './section-order';
import { DEFAULT_LAYOUT, SPLIT_LIMITS, SplitKey, WorklistLayout, clampTo, sanitizeLayout, sectionGrow, splitOwner, toggleCollapsed } from './split-layout';
import { SplitterComponent } from '../ui/splitter.component';
import { ColumnHead, buildHeads, headsInOrder } from './column-heads';
import { ColumnsDialogComponent, ColumnsDialogData, ColumnsDialogResult } from './columns-dialog.component';
import { GRIDS, GridColumns, GridId, GridLayout } from './grid-columns';
import {
  ExamRow, MODALITIES, REPORT_FILTERS, REPORT_STATE_KEY, SORT_FIELDS, displayDateTime, displayName, displayStudyHeader, reportState,
} from './exam.model';
import { UnsavedWork } from '../core/unsaved-work.service';
import { ScanLoaderComponent } from '@mri/shared/components/scan-loader/scan-loader.component';

type MainTab = 'db' | 'cdr' | 'backup';
type Source = 'his' | 'local' | 'orders';

interface Filters {
  patientId: string;
  patientName: string;
  modality: string;
  studyDesc: string;
  report: string;
  priority: string;
  accession: string;
  dept: string;
  dateOn: boolean;
  fromOn: boolean;
  toOn: boolean;
  from: string;
  to: string;
  search: string;
}

/** Rows looked at when a column is fitted to its content: enough to be representative, few enough to stay instant. */
const MAX_FIT_ROWS = 2000;
const PAGE_SIZE = 100;
const ROW_HEIGHT = 20;
/** The viewer opens at most this many exams together. */
const MAX_OPEN = 4;
const RECENT_KEY = 'pp.recent';
const LOADING_TEXT: Record<Source, TranslationKey> = { his: 'wl.loadingImages', local: 'wl.loadingLocal', orders: 'wl.loadingOrders' };
const HISTORY_KEY = 'pp.filter-history';
/** The filters that change which days of HIS orders are fetched; every other one only narrows what was fetched. */
const DATE_FILTERS: ReadonlySet<keyof Filters> = new Set<keyof Filters>(['dateOn', 'fromOn', 'toOn', 'from', 'to']);

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

@Component({
    selector: 'pp-worklist',
    imports: [FormsModule, NgTemplateOutlet, ScrollingModule, DragDropModule, IconComponent, SplitterComponent, TitlebarComponent, CdrTabComponent, BackupTabComponent, ScanLoaderComponent, TPipe],
    changeDetection: ChangeDetectionStrategy.Eager,
    templateUrl: './worklist.component.html',
    styleUrl: './worklist.component.scss',
    providers: [RemoteExams, ReportLockSession]
})
export class WorklistComponent implements OnInit {
  private readonly api = inject(WorklistApi);
  private readonly studies = inject(StudyService);
  private readonly reportsApi = inject(ReportService);
  private readonly templatesApi = inject(ReportTemplateService);
  private readonly authoring = inject(ReportAuthoring);
  /** Keeps two people from writing the same report; everybody else can still open and read it. */
  readonly lock = inject(ReportLockSession);
  private readonly departmentsApi = inject(DepartmentService);
  private readonly commands = inject(ExamCommands);
  private readonly menu = inject(MenuService);
  private readonly messages = inject(MessageService);
  private readonly dialog = inject(Dialog);
  private readonly destroyRef = inject(DestroyRef);
  readonly auth = inject(PpAuthService);
  readonly i18n = inject(I18nService);
  readonly bridge = inject(DesktopBridge);
  readonly updates = inject(UpdateService);
  readonly dicomweb = inject(DicomWebService);
  private readonly prefsService = inject(PrefsService);
  readonly remote = inject(RemoteExams);
  private readonly serversApi = inject(DicomServersApi);

  /** The order of the movable sections, from the user's saved preference (sanitised: a damaged value cannot hide one). */
  readonly sectionOrder = computed<SectionId[]>(() => sanitizeSectionOrder(this.prefsService.prefs().worklistOrder));

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Pane sizes and folded sections: the stored layout, or the one being dragged right now (saved when the drag ends). */
  private readonly live = signal<WorklistLayout | null>(null);
  readonly layout = computed<WorklistLayout>(() => this.live() ?? sanitizeLayout(this.prefsService.prefs().worklistLayout));
  /** The section that carries the divider between the exam grid and the report. */
  readonly splitOwner = computed(() => splitOwner(this.sectionOrder(), this.layout().collapsed));

  /** Visible columns, their order and widths of the three tables (saved per user; the drag in progress shows live). */
  private readonly storedLayout = (id: GridId) => () => this.prefsService.prefs().gridColumns?.[id];
  private readonly saveGrid = (id: GridId) => (layout: GridLayout) => this.prefsService.patch({ gridColumns: { ...this.prefsService.prefs().gridColumns, [id]: layout } });
  readonly examCols = new GridColumns('exams', this.storedLayout('exams'), this.saveGrid('exams'));
  readonly orderCols = new GridColumns('orders', this.storedLayout('orders'), this.saveGrid('orders'));
  readonly historyCols = new GridColumns('history', this.storedLayout('history'), this.saveGrid('history'));

  readonly examHeads: readonly ColumnHead<ExamRow>[] = buildHeads<ExamRow>('exams', {
    patientId: { label: 'wl.colPatientId', sort: 'patientId', key: true, text: (r) => r.patientId },
    patientName: { label: 'wl.colPatientName', sort: 'patientName', text: (r) => displayName(r) },
    sex: { label: 'wl.colSex', center: true, text: (r) => this.sex(r) },
    age: { label: 'wl.colAge', center: true, text: (r) => this.age(r) },
    modality: { label: 'wl.colModality', sort: 'modality', center: true, text: (r) => r.modality },
    description: { label: 'wl.colStudyDesc', sort: 'description', text: (r) => r.description },
    studyDate: { label: 'wl.colStudyDate', sort: 'receivedAt', center: true, text: (r) => displayDateTime(r.receivedAt) },
    report: {
      label: 'wl.colReport', sort: 'status', center: true,
      text: (r) => (isAway(r) ? this.whereabouts(r) : this.stateLabel(reportState(r.status))),
      state: (r) => (isAway(r) ? 'Remote' : reportState(r.status)),
    },
    series: { label: 'wl.colSeries', sort: 'seriesCount', center: true, text: (r) => (r.remote && !r.seriesCount ? '' : String(r.seriesCount)) },
    images: { label: 'wl.colImages', center: true, text: (r) => (r.remote && !r.imageCount ? '' : String(r.imageCount)) },
    priority: { label: 'wl.colPriority', sort: 'priority', center: true, text: (r) => (isAway(r) ? '' : r.priority) },
  });
  readonly orderHeads: readonly ColumnHead<HisWorklistItem>[] = buildHeads<HisWorklistItem>('orders', {
    patientId: { label: 'wl.colPatientId', text: (o) => o.medicalRecordNumber },
    patientName: { label: 'wl.colPatientName', text: (o) => o.patientName },
    sex: { label: 'wl.colSex', center: true, text: (o) => o.sex },
    age: { label: 'wl.colAge', center: true, text: (o) => o.ageDisplay },
    modality: { label: 'wl.colModality', center: true, text: (o) => o.modality },
    service: { label: 'wl.colService', text: (o) => o.serviceName },
    orderDate: { label: 'wl.colOrderDate', center: true, text: (o) => `${o.orderDate ?? ''} ${o.orderTime ?? ''}` },
    status: { label: 'wl.colStatus', center: true, text: (o) => o.orderStatusLabel, state: (o) => o.orderStatusLabel },
    seq: { label: 'wl.colSeq', center: true, text: (o) => (o.saved ? '' : String(o.sequenceNumber)) },
    view: { label: 'wl.colView', center: true, text: () => '' },
    orderNumber: { label: 'wl.colOrderNo', text: (o) => o.orderNumber },
    registrationNumber: { label: 'wl.colRegNo', text: (o) => o.registrationNumber },
    department: { label: 'wl.colDepartment', text: (o) => o.department },
    orderType: { label: 'wl.colOrderType', center: true, text: (o) => o.orderType },
    serviceCode: { label: 'wl.colServiceCode', text: (o) => o.serviceCode },
    testCode: { label: 'wl.colTestCode', text: (o) => o.testCode },
  });
  readonly historyHeads: readonly ColumnHead<ExamRow>[] = buildHeads<ExamRow>('history', {
    patientId: { label: 'wl.colPatientId', text: (r) => r.patientId },
    modality: { label: 'wl.colModality', center: true, text: (r) => r.modality },
    description: { label: 'wl.colStudyDesc', text: (r) => r.description },
  });
  /** The columns on screen, in the order the user chose. */
  readonly examVisible = computed(() => headsInOrder('exams', this.examHeads, this.examCols.layout()));
  readonly orderVisible = computed(() => headsInOrder('orders', this.orderHeads, this.orderCols.layout()));
  readonly historyVisible = computed(() => headsInOrder('history', this.historyHeads, this.historyCols.layout()));

  readonly viewport = viewChild<CdkVirtualScrollViewport>('viewport');
  readonly reportBox = viewChild<ElementRef<HTMLTextAreaElement>>('reportBox');

  readonly rowHeight = ROW_HEIGHT;
  readonly modalities = MODALITIES;
  readonly reportFilters = REPORT_FILTERS;
  readonly sortFields = SORT_FIELDS;
  readonly priorities = ['STAT', 'URGENT', 'ROUTINE'];

  readonly tab = signal<MainTab>('db');
  readonly source = signal<Source>('his');
  readonly filters = signal<Filters>(this.defaultFilters());
  /** The day last seen, against which dates left on "today" are recognised. */
  private day = isoDay(new Date());
  readonly sorts = signal<SortSpec[]>([{ field: 'receivedAt', dir: 'desc' }, { field: 'patientName', dir: 'asc' }, { field: 'modality', dir: 'asc' }]);
  readonly departments = signal<Department[]>([]);
  readonly templates = signal<ReportTemplate[]>([]);

  /** The platform's own exams, read page by page. */
  readonly localRows = signal<ExamRow[]>([]);
  /** Studies of the other servers that pass the filters; only the IMAGES tab lists them. */
  private readonly remoteRows = computed(() => {
    if (this.source() !== 'his' || !this.canRetrieve()) return [];
    const filters = this.activeFilters();
    return this.remote.rows().filter((r) => remoteMatches(r, filters));
  });
  readonly rows = computed(() => mergeRows(this.localRows(), this.remoteRows(), this.sorts()));
  private readonly remotePlan = signal<RemotePlan['reason']>('');
  /** The focused exam when the platform holds it. Printing, sending and editing have nothing to act on otherwise. */
  readonly held = computed(() => {
    const exam = this.focused();
    return exam && !isAway(exam) ? exam : null;
  });
  /** The HIS orders as fetched for the chosen dates; `orders` is what the other filters leave of them. */
  private readonly fetchedOrders = signal<HisWorklistItem[]>([]);
  readonly orders = computed(() => {
    const f = this.activeFilters();
    const needle = (f.search || f.patientName || f.patientId).trim().toLowerCase();
    return this.fetchedOrders().filter((o) => (!f.modality || o.modality === f.modality)
      && (!needle || `${o.patientName} ${o.medicalRecordNumber} ${o.serviceName}`.toLowerCase().includes(needle)))
      .sort(byPatientName);
  });
  readonly total = signal(0);
  readonly loading = signal(false);
  /** How far a long order list has got; null when there is nothing to count. */
  readonly progress = signal<{ done: number; total: number } | null>(null);
  readonly error = signal('');
  /** What the list on screen was asked with, so that an empty one can say why it is empty. */
  private readonly asked = signal<{ dates: AskedDates; filters: Filters }>({ dates: {}, filters: this.defaultFilters() });
  private readonly localFound = signal(0);
  readonly historyError = signal('');
  private readonly historyBusy = signal(false);
  /** Why the focused exam's report could not be read. Editing stays off then, so a saved report is not overwritten. */
  readonly reportFailed = signal('');
  readonly templatesFailed = signal(false);
  readonly phrasesFailed = this.authoring.phrasesFailed;
  private readonly departmentsFailed = signal(false);
  private page = 0;
  private generation = 0;

  readonly focused = signal<ExamRow | null>(null);
  readonly selectedIds = signal<ReadonlySet<string>>(new Set());
  private anchorIndex = -1;
  readonly focusedIndex = computed(() => {
    const f = this.focused();
    return f ? this.rows().findIndex((r) => r.id === f.id) : -1;
  });
  /** The selected exams the platform holds: what the exam commands act on. */
  readonly selection = computed(() => this.rows().filter((r) => this.selectedIds().has(r.id) && !isAway(r)));

  readonly history = signal<ExamRow[]>([]);
  readonly report = signal<Report | null>(null);
  readonly reportText = signal('');
  readonly impression = signal('');
  readonly reportDirty = signal(false);
  private readonly unsavedWork = inject(UnsavedWork);
  readonly reportBusy = signal(false);

  readonly reportMsg = signal('');
  readonly preview = signal(false);
  readonly tplCategory = signal('*');
  readonly tplKeyword = signal('');
  readonly tplChoice = signal('');
  readonly phraseChoice = signal('');

  private readonly refilter = new Subject<void>();
  private readonly search$ = new Subject<void>();

  readonly canEditReport = computed(() => this.auth.hasRole('ADMIN', 'RADIOLOGIST') && this.report()?.status !== 'SIGNED' && this.held() !== null && !this.reportFailed() && !this.lock.holder());
  /** Text typed and not saved. It still counts once somebody else holds the report, so that it can be copied out. */
  private readonly unsavedReport = computed(() => this.reportDirty() && (this.canEditReport() || this.lock.holder() !== ''));
  readonly visibleTemplates = computed(() => {
    const cat = this.tplCategory();
    const kw = this.tplKeyword().trim().toLowerCase();
    return this.templates().filter((t) => (cat === '*' || !t.modality || templateModality(t.modality) === templateModality(cat)) && (!kw || t.name.toLowerCase().includes(kw)));
  });
  /** Phrases for the focused exam's modality (plus the modality-neutral ones). */
  readonly visiblePhrases = computed(() => forModality(this.authoring.phrases(), this.focused()?.modality));
  readonly title = computed(() => this.i18n.t('wl.title', { version: this.bridge.info()?.version ?? '', user: this.auth.user()?.username ?? '' }));
  readonly statusText = computed(() => {
    const f = this.focused();
    const idx = this.focusedIndex();
    const exam = this.source() === 'orders' ? this.orders().length : this.total() + this.rows().length - this.localRows().length;
    return this.i18n.t('wl.status', {
      exam: idx >= 0 ? idx + 1 : 0, total: exam, series: f ? 1 : 0, seriesCount: f?.seriesCount ?? 0, image: f ? 1 : 0, imageCount: f?.imageCount ?? 0,
    });
  });
  readonly canWriteDicom = computed(() => this.auth.hasRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN'));
  readonly canImport = computed(() => this.auth.hasRole(...IMPORT_ROLES));
  /** The roles the server lets search and retrieve from other DICOM servers. */
  readonly canRetrieve = computed(() => this.auth.hasRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN'));
  /** Backups are the administrator's; the server refuses everyone else too. */
  readonly canBackup = computed(() => this.auth.hasRole('ADMIN'));
  /** The Backup tab while it is shown; its buttons are in the toolbar above it. */
  readonly backupTab = viewChild(BackupTabComponent);
  readonly canRunBackup = computed(() => {
    const view = this.backupTab()?.view();
    return !!view && view.agentOnline && !view.pending && !view.status.running;
  });
  /** What the user chose in Worklist Configuration (the standard worklist when nothing was chosen). */
  readonly config = computed(() => sanitizeWorklistConfig(this.prefsService.prefs().worklistConfig));
  /** The filters as they are applied: a field hidden in the configuration cannot hold exams back without being seen. */
  private readonly activeFilters = computed<Filters>(() => {
    const f = this.filters();
    const hidden = this.config().hiddenFilters;
    if (!hidden.length) return f;
    const shown = { ...f };
    for (const k of hidden) shown[k] = '';
    return shown;
  });

  /** Dates that can list nothing; shown on the date boxes and in place of the list. */
  readonly dateProblem = computed(() => {
    const source = this.source();
    if (source === 'local') return '';
    // The HIS cannot search "every date" for a patient ID, so the date boxes always apply to orders.
    const cfg = source === 'orders' ? { ...this.config(), patientIdSearchesAllDates: false } : this.config();
    const { fromDate, toDate } = dateRange(cfg, this.activeFilters());
    if (source === 'his') return fromDate && toDate && fromDate > toDate ? this.i18n.t('wl.errDateOrder') : '';
    const query = orderQuery(fromDate, toDate, isoDay(new Date()));
    if (query.kind === 'unfinished') return this.i18n.t('wl.errDateYear');
    return query.kind === 'reversed' ? this.i18n.t('wl.errDateOrder') : '';
  });

  readonly listHasRows = computed(() => (this.source() === 'orders' ? this.orders() : this.rows()).length > 0);
  /** The load that follows sign-in shows the loader at once; later ones only when they take a moment. */
  readonly firstLoad = signal(true);
  /** Which tab's exams `localRows` holds. */
  private rowsOf: Source = 'his';
  /** The crest loader's text and percentage while the list on screen has nothing to show yet, else null. */
  readonly listLoader = computed(() => {
    if (this.listHasRows()) return null;
    const source = this.source();
    const search = source === 'his' ? this.remote.searching() : null;
    if (!this.loading() && !search) return null;
    const p = this.progress();
    return {
      message: !this.loading() && search ? this.i18n.t('img.searching', search) : this.i18n.t(LOADING_TEXT[source]),
      // The days read so far where that is known; until the first answer the loader estimates.
      percent: source === 'orders' && p && p.done > 0 ? Math.floor((p.done / p.total) * 100) : null,
    };
  });

  /** The banner over the list while studies are being brought from another server; it blocks nothing. */
  readonly fetchBanner = computed(() => {
    const running = [...this.remote.retrieving().values()];
    if (!running.length) return null;
    return {
      message: this.i18n.t('ret.banner', { count: running.length }),
      percent: Math.floor(running.reduce((sum, percent) => sum + percent, 0) / running.length),
    };
  });

  /** Shown in place of an empty exam or order list. */
  readonly emptyList = computed(() => {
    const source = this.source();
    const asked = this.asked();
    return emptyNote({
      source,
      imageServer: source === 'his' ? this.imageServerState() : undefined,
      error: this.error(),
      dates: asked.dates,
      // Orders are narrowed on this computer as the user types; the other lists show what was last asked for.
      filters: this.filterList(source, source === 'orders' ? this.activeFilters() : asked.filters),
      found: source === 'orders' ? this.fetchedOrders().length : source === 'local' ? this.localFound() : this.total(),
    }, this.i18n.t, this.i18n.lang());
  });

  /** What stands in the way of listing another server's studies, if anything does. */
  private imageServerState(): 'none' | 'noneAdmin' | 'noCriterion' | undefined {
    if (!this.canRetrieve()) return undefined;
    if (this.remote.servers()?.length === 0) return this.auth.hasRole('ADMIN') ? 'noneAdmin' : 'none';
    return this.remotePlan() === 'noCriterion' && this.remote.servers()?.length ? 'noCriterion' : undefined;
  }

  /** Shown in place of an empty "patient's exams" table. */
  readonly historyNote = computed(() => {
    if (this.history().length) return '';
    const row = this.focused();
    if (!row) return this.i18n.t('hist.select');
    if (!row.patientId) return this.i18n.t('hist.noId');
    if (this.historyError()) return this.historyError();
    return this.i18n.t(this.historyBusy() ? 'wl.loading' : 'hist.none');
  });

  constructor() {
    // Tell the rest of the application, which must not restart over an unsaved report.
    effect(() => this.unsavedWork.report.set(this.unsavedReport()));
    this.destroyRef.onDestroy(() => this.unsavedWork.report.set(false));
    this.refilter.pipe(debounceTime(350), takeUntilDestroyed()).subscribe(() => void this.reload());
    this.search$.pipe(debounceTime(0), takeUntilDestroyed()).subscribe(() => void this.reload());
    interval(30_000).pipe(takeUntilDestroyed()).subscribe(() => { if (!this.followDay()) this.silentRefresh(); });
    this.followReportLock();
  }

  /** Ties the report panel to the editing lock: which report it is, when it is being written, when it is done. */
  private followReportLock(): void {
    effect(() => {
      const id = this.auth.hasRole('ADMIN', 'RADIOLOGIST') ? (this.held()?.id ?? null) : null;
      untracked(() => this.lock.watch(id));
    });
    effect(() => {
      this.reportText();
      this.impression();
      if (this.reportDirty()) untracked(() => this.lock.changed());
    });
    const signed = computed(() => this.report()?.status === 'SIGNED');
    effect(() => { if (signed()) untracked(() => this.lock.release()); });
    // What the other person wrote is loaded before the box opens again; unsaved text here is left alone.
    this.lock.freed.pipe(takeUntilDestroyed()).subscribe((id) => {
      const exam = this.held();
      if (exam?.id === id && !this.reportDirty()) this.loadReport(exam);
    });
  }

  ngOnInit(): void {

    this.destroyRef.onDestroy(() => this.generation++); // ends a long order listing
    this.loadLookups();
    void this.reload().finally(() => this.firstLoad.set(false));
  }

  /** The choices offered by the department filter, templates and phrases. */
  private loadLookups(): void {
    this.departmentsApi.list().subscribe({
      next: (d) => { this.departments.set(d); this.departmentsFailed.set(false); },
      error: () => this.departmentsFailed.set(true),
    });
    this.templatesApi.list().subscribe({
      next: (t) => { this.templates.set(t); this.templatesFailed.set(false); },
      error: () => this.templatesFailed.set(true),
    });
    void this.authoring.loadPhrases();
  }

  private why(error: unknown): string {
    return this.i18n.t(failureReason(error));
  }

  /** The filters narrowing a list, as "Label: value". Dates are described separately. */
  private filterList(source: Source, f: Filters): string[] {
    const item = (label: TranslationKey, value: string) => (value.trim() ? `${this.i18n.t(label)}: ${value.trim()}` : '');
    const patient = [item('wl.colPatientId', f.patientId), item('wl.colPatientName', f.patientName)];
    if (source === 'local') return [...patient, item('wl.colStudyDesc', f.studyDesc)].filter(Boolean);
    if (source === 'orders') {
      // Orders are narrowed by modality and by the first of the text boxes that is filled.
      const text = f.search.trim() ? item('common.search', f.search) : patient[1] || patient[0];
      return [item('wl.colModality', f.modality), text].filter(Boolean);
    }
    // The server takes one text, so the accession number is only used when no box before it is filled.
    const accession = f.search.trim() || f.patientId.trim() || f.patientName.trim() ? '' : f.accession;
    return [
      item('wl.colModality', f.modality), item('wl.colPriority', f.priority),
      item('wl.colReport', f.report && this.stateLabel(this.reportFilters.find((r) => r.statuses === f.report)?.state)),
      item('wl.colDept', f.dept && (this.departments().find((d) => d.id === f.dept)?.name ?? '')),
      item('common.search', f.search), ...patient, item('wl.colAccession', accession), item('wl.colStudyDesc', f.studyDesc),
    ].filter(Boolean);
  }

  // ── Filters ────────────────────────────────────────────────────────────────
  /** Today's exams only; an earlier range is one date away. */
  private defaultFilters(): Filters {
    const today = isoDay(new Date());
    return {
      patientId: '', patientName: '', modality: '', studyDesc: '', report: '', priority: '', accession: '', dept: '',
      dateOn: true, fromOn: true, toOn: true, from: today, to: today, search: '',
    };
  }

  setFilter<K extends keyof Filters>(key: K, value: Filters[K], immediate = false): void {
    this.filters.update((f) => ({ ...f, [key]: value }));
    // Typing must not send the HIS back for every day in the range.
    if (this.source() === 'orders' && !DATE_FILTERS.has(key)) return;
    if (immediate) this.search$.next(); else this.refilter.next();
  }

  clearFilters(): void {
    this.filters.set(this.defaultFilters());
    this.search$.next();
  }

  /** Remembers what was searched so the field's drop-down arrow can offer it again. */
  private remember(key: string, value: string): void {
    if (!value.trim()) return;
    try {
      const all = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '{}') as Record<string, string[]>;
      all[key] = [value, ...(all[key] ?? []).filter((v) => v !== value)].slice(0, 10);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(all));
    } catch { /* storage unavailable */ }
  }

  showHistory(key: keyof Filters, ev: MouseEvent): void {
    let items: string[] = [];
    try { items = (JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '{}') as Record<string, string[]>)[key] ?? []; } catch { /* none */ }
    const menu: MenuItem[] = items.length
      ? items.map((v) => ({ label: v, run: () => this.setFilter(key, v as never, true) }))
      : [{ label: this.i18n.t('wl.noHistory'), disabled: true }];
    this.menu.open(ev.currentTarget as HTMLElement, [{ label: this.i18n.t('wl.clearHistory'), run: () => this.setFilter(key, '' as never, true) }, { separator: true }, ...menu], { below: true });
  }

  choice(key: 'modality' | 'report' | 'priority' | 'dept', ev: MouseEvent): void {
    const f = this.filters();
    let entries: { label: string; value: string }[];
    switch (key) {
      case 'modality': entries = this.modalities.map((m) => ({ label: m, value: m })); break;
      case 'report': entries = this.reportFilters.map((r) => ({ label: this.stateLabel(r.state), value: r.statuses })); break;
      case 'priority': entries = this.priorities.map((p) => ({ label: p, value: p })); break;
      default: entries = this.departments().map((d) => ({ label: d.name, value: d.id }));
    }
    const missing: MenuItem[] = key === 'dept' && !entries.length
      ? [{ label: this.i18n.t(this.departmentsFailed() ? 'dept.failed' : 'dept.none'), disabled: true }]
      : [];
    this.menu.open(ev.currentTarget as HTMLElement,
      [{ label: this.i18n.t('wl.all'), checked: !f[key], run: () => this.setFilter(key, '', true) }, { separator: true },
        ...entries.map((e) => ({ label: e.label, checked: f[key] === e.value, run: () => this.setFilter(key, e.value, true) })), ...missing], { below: true });
  }

  /** Display text of a report state (the worklist's Report column and filter). */
  stateLabel(state: ReturnType<typeof reportState> | undefined): string {
    return state ? this.i18n.t(REPORT_STATE_KEY[state]) : '';
  }

  choiceLabel(key: 'report' | 'dept'): string {
    const v = this.filters()[key];
    if (!v) return '';
    return key === 'report' ? this.stateLabel(this.reportFilters.find((r) => r.statuses === v)?.state) : this.departments().find((d) => d.id === v)?.name ?? '';
  }

  // ── Loading ────────────────────────────────────────────────────────────────
  private buildQuery(page: number): WorklistQuery {
    const f = this.activeFilters();
    const q = f.search.trim() || f.patientId.trim() || f.patientName.trim() || f.accession.trim() || f.studyDesc.trim();
    return {
      q: q || undefined,
      status: f.report || undefined,
      modality: f.modality || undefined,
      priority: f.priority || undefined,
      departmentId: f.dept || undefined,
      ...dateRange(this.config(), f),
      page, size: PAGE_SIZE, sorts: this.sorts(),
    };
  }

  /** Text filters the API cannot express are applied to the rows that arrive. */
  private matchesLocalFilters(r: ExamRow): boolean {
    const f = this.activeFilters();
    const has = (hay: string | null, needle: string) => !needle.trim() || (hay ?? '').toLowerCase().includes(needle.trim().toLowerCase());
    return has(r.patientId, f.patientId) && has(r.patientName?.replace(/\^/g, ' ') ?? '', f.patientName) && has(r.description, f.studyDesc);
  }

  async reload(force = false): Promise<void> {
    const gen = ++this.generation;
    this.page = 0;
    this.error.set('');
    this.progress.set(null);
    const f = this.filters();
    for (const k of ['patientId', 'patientName', 'studyDesc', 'accession'] as const) this.remember(k, f[k]);
    if (f.search) this.remember('search', f.search);
    if (this.departmentsFailed() || this.templatesFailed() || this.authoring.phrasesFailed()) this.loadLookups();
    const { fromDate, toDate } = dateRange(this.config(), this.activeFilters());
    this.asked.set({ dates: { from: fromDate, to: toDate }, filters: this.activeFilters() });

    if (this.source() === 'orders') return this.loadOrders(gen);
    if (this.source() === 'local') return this.loadLocal(gen);

    const dateProblem = this.dateProblem();
    if (dateProblem) {
      // The focused exam and its report stay: a date still being typed must not throw away unsaved text.
      this.localRows.set([]);
      this.total.set(0);
      this.error.set(dateProblem);
      this.loading.set(false);
      return;
    }

    void this.searchImageServers(force);
    this.loading.set(true);
    try {
      const res = await firstValueFrom(this.api.query(this.buildQuery(0)));
      if (gen !== this.generation) return;
      this.localRows.set(res.content.filter((r) => this.matchesLocalFilters(r)));
      this.total.set(res.totalElements);
      this.restoreFocus();
      this.refreshDetails();
    } catch (e) {
      if (gen === this.generation) this.error.set(this.i18n.t('wl.errLoad', { why: this.why(e) }));
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
    // Filters applied here can leave the first page nearly empty, with nothing to scroll, while later pages match.
    if (gen === this.generation && this.localRows().length < PAGE_SIZE) await this.loadMore(PAGE_SIZE - this.localRows().length);
  }

  private async searchImageServers(force: boolean): Promise<void> {
    if (!this.canRetrieve()) return;
    const filters = this.activeFilters();
    const plan = planRemote(filters, dateRange(this.config(), filters), isoDay(new Date()));
    this.remotePlan.set(plan.reason);
    await this.remote.search(plan, force);
  }

  private hasMorePages(): boolean {
    return (this.page + 1) * PAGE_SIZE < this.total();
  }

  /** Reads further pages until `wanted` more rows are listed or the server has no more. */
  async loadMore(wanted = 1): Promise<void> {
    if (this.source() !== 'his' || this.loading() || !this.hasMorePages()) return;
    const gen = this.generation;
    this.loading.set(true);
    try {
      const target = this.localRows().length + wanted;
      do {
        const res = await firstValueFrom(this.api.query(this.buildQuery(this.page + 1)));
        if (gen !== this.generation) return;
        this.page++;
        this.error.set('');
        this.localRows.update((r) => [...r, ...res.content.filter((x) => this.matchesLocalFilters(x) && !r.some((y) => y.id === x.id))]);
      } while (this.localRows().length < target && this.hasMorePages());
    } catch (e) {
      // What is shown stays, but the user is told that there is more.
      if (gen === this.generation) this.error.set(this.i18n.t('list.moreFailed', { why: this.why(e) }));
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  onScrolled(): void {
    const vp = this.viewport();
    if (!vp) return;
    // More of the platform's exams are read as the list passes the last one shown, which need not be the last row.
    const rows = this.rows();
    let last = rows.length - 1;
    while (last >= 0 && rows[last].remote) last--;
    if (vp.getRenderedRange().end >= last + 1 - 20) void this.loadMore();
  }

  /** True when a new day moved the dates, so the list has been read again. */
  private followDay(): boolean {
    const previous = this.day;
    this.day = isoDay(new Date());
    const moved = rollDates(this.filters(), previous, this.day);
    if (!moved) return false;
    this.filters.update((f) => ({ ...f, ...moved }));
    void this.reload();
    return true;
  }

  private silentRefresh(): void {
    if (this.tab() !== 'db' || this.source() !== 'his' || this.loading() || this.dateProblem()) return;
    const gen = this.generation;
    const vp = this.viewport();
    if (vp && vp.measureScrollOffset() > ROW_HEIGHT * 3) return; // do not disturb a user who is scrolled down
    firstValueFrom(this.api.query(this.buildQuery(0))).then((res) => {
      if (gen !== this.generation) return;
      this.error.set(''); // the server answers again
      if (this.page !== 0) return; // a scrolled list is not replaced by its first page
      const incoming = res.content.filter((r) => this.matchesLocalFilters(r));
      const cur = this.localRows();
      const changed = incoming.length !== Math.min(cur.length, incoming.length) || incoming.some((r, i) => cur[i]?.id !== r.id || cur[i]?.status !== r.status || cur[i]?.seriesCount !== r.seriesCount);
      if (changed || res.totalElements !== this.total()) {
        this.localRows.set(incoming);
        this.total.set(res.totalElements);
        this.restoreFocus();
      }
    }).catch((e) => {
      if (gen === this.generation) this.error.set(this.i18n.t('list.refreshFailed', { why: this.why(e) }));
    });
  }

  private async loadOrders(gen: number): Promise<void> {
    this.loading.set(true);
    try {
      // The HIS cannot search "every date" for a patient ID, so the date boxes always apply to orders.
      const { fromDate, toDate } = dateRange({ ...this.config(), patientIdSearchesAllDates: false }, this.activeFilters());
      const query = orderQuery(fromDate, toDate, isoDay(new Date()));
      if (query.kind === 'reversed') return this.showNoOrders(this.i18n.t('wl.errDateOrder'));
      if (query.kind === 'unfinished') return this.showNoOrders(this.i18n.t('wl.errDateYear'));
      // Without a date box the server lists its today.
      const day = query.kind === 'day' ? query.date ?? isoDay(new Date()) : '';
      const dates = query.kind === 'range' ? { from: query.from, to: query.to } : { from: day, to: day };
      this.asked.update((a) => ({ ...a, dates }));
      if (query.kind === 'range') return await this.loadOrderRange(gen, dayStretches(query.from, query.to, ORDER_CHUNK_DAYS, ORDER_FIRST_DAYS));
      const page = await firstValueFrom(this.studies.getHisWorklist(query.date));
      if (gen !== this.generation) return;
      this.fetchedOrders.set(page.content);
      this.localRows.set([]);
      if (page.content.some((o) => o.saved)) this.reportMissing([day]);
      else if (!page.hisAvailable) this.error.set(this.i18n.t('wl.errHis'));
    } catch (e) {
      if (gen === this.generation) this.showNoOrders(this.i18n.t('wl.errOrders', { why: this.why(e) }));
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  /**
   * Lists the stretches one after another, showing each as it arrives. A newer search, another list or closing the
   * worklist moves the generation on, which ends the reading.
   */
  private async loadOrderRange(gen: number, stretches: DayStretch[]): Promise<void> {
    const total = stretches.reduce((n, s) => n + dayCount(s), 0);
    let done = 0;
    let listed = false;
    const unread: string[] = [];
    for (const [i, stretch] of stretches.entries()) {
      if (total > dayCount(stretches[0])) this.progress.set({ done, total });
      let page: HisWorklistPage;
      try {
        page = await firstValueFrom(this.studies.getHisWorklistRange(stretch.from, stretch.to));
      } catch (e) {
        if (i === 0) throw e; // nothing listed yet: reported as a list that could not be read
        if (gen === this.generation) this.stopOrders(stretch.to);
        return;
      }
      if (gen !== this.generation) return;
      // An older server ignores from/to and answers with today, which must not pass for the range asked for.
      if (!page.failedDays) return this.showNoOrders(this.i18n.t('wl.errRangeUnsupported'));
      // Nothing of a stretch could be read: the HIS is down or has no such days, so asking for older ones is no use.
      // Orders the server saved earlier are still listed below before the reading stops. The first stretch of a long range
      // is too short to tell (they may all be days to come), so it never ends the reading by itself.
      const silent = !page.hisAvailable && !page.content.some((o) => o.saved);
      const probe = silent && i === 0 && stretches.length > 1;
      if (silent && !probe) {
        if (listed) return this.stopOrders(stretch.to);
        this.showNoOrders(this.i18n.t('wl.errHis'));
        return;
      }
      listed ||= !silent;
      if (i === 0) {
        this.fetchedOrders.set(page.content);
        this.localRows.set([]);
      } else {
        this.fetchedOrders.update((all) => [...all, ...page.content]);
      }
      done += dayCount(stretch);
      unread.push(...page.failedDays);
      if (unread.length) this.reportMissing(unread);
      if (!page.hisAvailable && !probe && i < stretches.length - 1) return this.stopOrders(stretches[i + 1].to);
    }
    this.progress.set(null);
  }

  /** Names the days the HIS did not return, and says so when saved orders stand in for them. */
  private reportMissing(days: readonly string[]): void {
    const count = this.fetchedOrders().filter((o) => o.saved).length;
    this.error.set(count
      ? this.i18n.t('wl.errOrdersSaved', { days: missingDays(days), count })
      : this.i18n.t('wl.errOrdersPartial', { days: missingDays(days) }));
  }

  /** What was listed stays; the user is told from which day back it is missing. */
  private stopOrders(upTo: string): void {
    this.progress.set(null);
    this.error.set(this.i18n.t('wl.errOrdersStopped', { date: upTo }));
  }

  /** Orders of the previous dates must not stay on screen under dates that could not be listed. */
  private showNoOrders(reason: string): void {
    this.fetchedOrders.set([]);
    this.error.set(reason);
  }

  private async loadLocal(gen: number): Promise<void> {
    this.loading.set(true);
    try {
      const ids = this.recentIds();
      // An empty list fills as the studies arrive, so one slow answer does not hold back the rest; a list already on
      // screen is replaced in one go.
      const filling = !this.localRows().length;
      const found: (StudyDetail | null)[] = ids.map(() => null);
      const arrived = () => found.filter((r): r is StudyDetail => r !== null);
      let failure: unknown;
      await Promise.all(ids.map(async (id, i) => {
        try {
          found[i] = await firstValueFrom(this.studies.getStudy(id));
        } catch (e) {
          failure = e;
          return;
        }
        if (filling && gen === this.generation) this.localRows.set(arrived().filter((r) => this.matchesLocalFilters(r)));
      }));
      const list = arrived();
      if (gen !== this.generation) return;
      const failed = ids.length - list.length;
      if (failed) {
        const gone = (failure as { status?: number } | undefined)?.status === 404;
        this.error.set(list.length
          ? this.i18n.t('list.localPartial', { count: failed })
          : this.i18n.t('list.localFailed', { count: failed, why: gone ? this.i18n.t('why.gone') : this.why(failure) }));
      }
      this.localFound.set(list.length);
      this.localRows.set(list.filter((r) => this.matchesLocalFilters(r)));
      this.total.set(this.localRows().length);
      this.restoreFocus();
      this.refreshDetails();
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  private recentIds(): string[] {
    try {
      const all = JSON.parse(localStorage.getItem(`${RECENT_KEY}.${this.auth.user()?.username}`) ?? '[]') as string[];
      return all.filter((x) => typeof x === 'string');
    } catch { return []; }
  }

  private rememberOpened = (ids: string[]): void => {
    try {
      const key = `${RECENT_KEY}.${this.auth.user()?.username}`;
      const next = [...ids, ...this.recentIds().filter((x) => !ids.includes(x))].slice(0, 50);
      localStorage.setItem(key, JSON.stringify(next));
    } catch { /* storage unavailable */ }
  };

  private forgetOpened = (ids: string[]): void => {
    try {
      localStorage.setItem(`${RECENT_KEY}.${this.auth.user()?.username}`, JSON.stringify(this.recentIds().filter((x) => !ids.includes(x))));
    } catch { /* storage unavailable */ }
  };

  setSource(s: Source | 'backup'): void {
    if (s === 'backup') { this.tab.set('cdr'); return; }
    this.source.set(s);
    // IMAGES and LOCAL share the exam rows: one's must not stand under the other's tab while it loads.
    if (s !== 'orders' && s !== this.rowsOf) {
      this.rowsOf = s;
      this.localRows.set([]);
      this.total.set(0);
    }
    this.focus(null); // also clears the previous exam's report and patient history, which would otherwise stay on screen
    this.selectedIds.set(new Set());
    void this.reload();
  }

  // ── Sorting ────────────────────────────────────────────────────────────────
  setSortField(i: number, field: string): void {
    this.sorts.update((s) => s.map((x, j) => (j === i ? { ...x, field } : x)));
    void this.reload();
  }

  toggleSortDir(i: number): void {
    this.sorts.update((s) => s.map((x, j) => (j === i ? { ...x, dir: x.dir === 'asc' ? 'desc' : 'asc' } : x)));
    void this.reload();
  }

  headerSort(field: string): void {
    this.sorts.update((s) => {
      const head = s[0];
      const dir: SortSpec['dir'] = head.field === field && head.dir === 'asc' ? 'desc' : 'asc';
      const next: SortSpec[] = [{ field, dir }, ...s.filter((x) => x.field !== field)];
      return next.slice(0, 3);
    });
    void this.reload();
  }

  sortMark(field: string): string {
    const h = this.sorts()[0];
    return h.field === field ? (h.dir === 'asc' ? ' ▲' : ' ▼') : '';
  }

  // ── Selection ──────────────────────────────────────────────────────────────
  select(row: ExamRow, index: number, ev?: MouseEvent): void {
    if (ev?.shiftKey && this.anchorIndex >= 0) {
      const [a, b] = [Math.min(this.anchorIndex, index), Math.max(this.anchorIndex, index)];
      this.selectedIds.set(new Set(this.rows().slice(a, b + 1).map((r) => r.id)));
    } else if (ev?.ctrlKey || ev?.metaKey) {
      const next = new Set(this.selectedIds());
      if (next.has(row.id)) next.delete(row.id); else next.add(row.id);
      this.selectedIds.set(next);
      this.anchorIndex = index;
    } else {
      this.selectedIds.set(new Set([row.id]));
      this.anchorIndex = index;
    }
    this.focus(row);
  }

  private focus(row: ExamRow | null): void {
    if (row?.id === this.focused()?.id) return;
    this.focused.set(row);
    this.clearReportBox();
    this.history.set([]);
    this.historyError.set('');
    this.historyBusy.set(false);
    if (!row) return;
    this.loadDetails(row, true);
    if (isAway(row)) this.reportMsg.set(this.i18n.t('img.onServer', { server: row.remote!.server }));
  }

  /**
   * Loads the focused exam's report and the patient's other exams. A refresh passes `withReport: false` while the
   * reader has unsaved text, so what they typed is never replaced by the saved copy.
   */
  private loadDetails(row: ExamRow, withReport: boolean): void {
    if (withReport && !isAway(row)) this.loadReport(row);
    if (row.patientId) {
      this.historyBusy.set(true);
      const patientId = row.patientId;
      allPages((page) => this.api.query({ patientId, page, size: 500, sorts: [{ field: 'receivedAt', dir: 'desc' }] }))
        .then((all) => {
          if (this.focused()?.id !== row.id) return;
          this.history.set(all);
          this.historyError.set('');
          this.historyBusy.set(false);
        })
        .catch((e) => {
          if (this.focused()?.id !== row.id) return;
          this.historyError.set(this.i18n.t('hist.failed', { why: this.why(e) }));
          this.historyBusy.set(false);
        });
    }
  }

  private loadReport(row: ExamRow): void {
    this.reportsApi.getReport(row.id).subscribe({
      next: (r) => {
        if (this.focused()?.id !== row.id) return;
        this.reportFailed.set('');
        this.report.set(r);
        this.reportText.set(r?.content ?? '');
        this.impression.set(r?.impression ?? '');
      },
      error: (e) => {
        // A refresh that fails leaves the report already on screen as it is.
        if (this.focused()?.id !== row.id || this.report()) return;
        this.reportFailed.set(this.i18n.t('rpt.loadFailed', { why: this.why(e) }));
      },
    });
  }

  private clearReportBox(): void {
    this.report.set(null);
    this.reportText.set('');
    this.impression.set('');
    this.reportDirty.set(false);
    this.reportMsg.set('');
    this.reportFailed.set('');
    this.preview.set(false);
  }

  private restoreFocus(): void {
    const f = this.focused();
    if (!f) return;
    const still = this.rows().find((r) => r.id === f.id);
    // An exam can leave the list by itself (a new day, another reader's change): unsaved text stays with its exam.
    if (!still && this.reportDirty()) return;
    if (!still) { this.focus(null); this.selectedIds.set(new Set()); return; } // also clears the gone exam's report and history
    this.focused.set(still);
  }

  /** After a refresh: brings the report and the patient's history up to date for the exam that stays in focus. */
  private refreshDetails(): void {
    const f = this.focused();
    if (f) this.loadDetails(f, !this.reportDirty());
  }

  selectHistory(row: ExamRow): void {
    this.focused.update(() => row);
    this.selectedIds.set(new Set([row.id]));
    // Nothing of the previous exam's report may stay under this one, also when this one's cannot be read.
    this.clearReportBox();
    this.loadReport(row);
  }

  /** Closing the window or quitting with an unsaved report asks first; the desktop shell shows the question. */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(ev: BeforeUnloadEvent): void {
    if (!this.unsavedReport()) return;
    ev.preventDefault();
    ev.returnValue = false as never;
  }

  @HostListener('window:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    if (this.tab() !== 'db') return;
    const target = ev.target as HTMLElement;
    const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
    if (ev.key === 'F5') { ev.preventDefault(); void this.reload(true); return; }
    if (typing) return;
    const rows = this.rows();
    if (!rows.length) return;
    const i = this.focusedIndex();
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const n = Math.max(0, Math.min(rows.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1)));
      this.select(rows[n], n, ev as unknown as MouseEvent);
      this.viewport()?.scrollToIndex(Math.max(0, n - 3));
    } else if (ev.key === 'Enter' && i >= 0) {
      ev.preventDefault();
      this.enterAction();
    } else if (ev.key === 'F2' && i >= 0) {
      ev.preventDefault();
      this.focusReport();
    }
  }

  // ── Commands ───────────────────────────────────────────────────────────────
  private context(): ExamMenuContext {
    return {
      selection: this.selection(),
      reload: () => { void this.reload(); void this.refreshServerRow(); },
      focusReport: () => this.focusReport(),
      templates: () => this.templates().map((t) => ({ name: t.name, body: t.body })),
      applyTemplate: (body) => this.applyTemplate(body),
      rememberOpened: this.rememberOpened,
      forget: this.forgetOpened,
    };
  }

  open(mode: 'normal' | 'compare' | 'new-old' | 'key-image'): Promise<void> {
    const picked = this.rows().filter((r) => this.selectedIds().has(r.id));
    const chosen = picked.length ? picked : this.focused() ? [this.focused() as ExamRow] : [];
    if (chosen.some(isAway)) return this.retrieveAndOpen(chosen.slice(0, MAX_OPEN), mode);
    return this.commands.openExam(chosen, mode, this.context());
  }

  /** Brings the studies that are still on another server, then opens all of them in the viewer. */
  private async retrieveAndOpen(chosen: ExamRow[], mode: 'normal' | 'compare' | 'new-old' | 'key-image'): Promise<void> {
    const exams: ExamRow[] = [];
    for (const row of chosen) {
      if (!isAway(row)) { exams.push(row); continue; }
      try {
        const studyId = await this.remote.retrieve(row);
        if (!studyId) return;
        this.followRetrieved(row.id, studyId);
        exams.push({ ...row, id: studyId });
      } catch (e) {
        await this.messages.alert(await this.retrieveProblem(row.remote!.server, e));
        return;
      }
    }
    await this.commands.openExam(exams, mode, this.context());
    void this.reload(); // the platform's list has them now
  }

  /** A study that has arrived takes the platform's identifier: the selection and the open report follow it. */
  private followRetrieved(before: string, studyId: string): void {
    if (this.selectedIds().has(before)) {
      this.selectedIds.update((ids) => new Set([...ids].map((id) => (id === before ? studyId : id))));
    }
    if (this.focused()?.id === before) this.focus(this.rows().find((r) => r.id === studyId) ?? null);
  }

  /** A command may have changed the focused study. The platform's list reloads; a row another server listed is re-read. */
  private async refreshServerRow(): Promise<void> {
    const id = this.focused()?.remote?.studyId;
    if (!id) return;
    try {
      const { status, priority } = await firstValueFrom(this.studies.getStudy(id));
      this.remote.patch(id, { status, priority });
    } catch { /* the row keeps what it showed; Search reads it again */ }
  }

  /** Why a study did not come, with what the other server needs to be told when that is the likely cause. */
  private async retrieveProblem(server: string, e: unknown): Promise<string> {
    const error = e instanceof RetrieveFailed ? e.message : apiError(e, this.i18n, 'ret.retrieveFail');
    // Advice about registering us applies only when the other server had to send the study itself.
    if (e instanceof RetrieveFailed && e.streamed) return this.i18n.t('img.retrieveFail', { server, error });
    let advice = this.i18n.t('img.askAdmin', { server });
    if (this.auth.hasRole('ADMIN')) {
      try {
        const own = await firstValueFrom(this.serversApi.ownAddress());
        advice = this.i18n.t('img.askRegister', { server, aet: own.aeTitle ?? '?', ip: own.hostIp ?? '?', port: own.port });
      } catch { /* the general advice stands */ }
    }
    return `${this.i18n.t('img.retrieveFail', { server, error })}\n\n${advice}`;
  }

  rowMenu(ev: MouseEvent, row: ExamRow, index: number): void {
    ev.preventDefault();
    if (!this.selectedIds().has(row.id)) this.select(row, index);
    const items = isAway(row)
      ? [{ id: 'open', label: this.i18n.t('img.retrieveOpen'), run: () => void this.open('normal') }]
      : this.commands.menuFor(row, this.context());
    this.menu.open({ x: ev.clientX, y: ev.clientY }, items);
  }

  private static readonly SECTION_LABELS: Record<SectionId, TranslationKey> = {
    filters: 'wl.secFilters', grid: 'wl.secGrid', report: 'wl.secReport',
  };

  sectionLabel(id: SectionId): TranslationKey { return WorklistComponent.SECTION_LABELS[id]; }

  dropSection(e: CdkDragDrop<unknown>): void {
    if (e.previousIndex === e.currentIndex) return;
    this.prefsService.patch({ worklistOrder: moveSection(this.sectionOrder(), e.previousIndex, e.currentIndex) });
  }

  /** Keyboard / button alternative to dragging. */
  moveSectionBy(index: number, delta: -1 | 1): void {
    this.prefsService.patch({ worklistOrder: moveSection(this.sectionOrder(), index, index + delta) });
  }

  // ── Split panes and folded sections ────────────────────────────────────────
  isCollapsed(id: SectionId): boolean { return this.layout().collapsed.includes(id); }

  grow(id: SectionId): number | null { return sectionGrow(id, this.layout()); }

  toggleSection(id: SectionId): void {
    this.saveLayout({ ...this.layout(), collapsed: toggleCollapsed(this.layout().collapsed, id) });
  }

  private saveLayout(layout: WorklistLayout): void {
    this.prefsService.patch({ worklistLayout: layout });
  }

  private splitBase = 0;
  private splitSpan = 1;

  /** The height the grid and the report share, which a grid-share drag is measured against. */
  private pairHeight(): number {
    const h = (selector: string) => this.host.nativeElement.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0;
    return Math.max(1, h('.s-grid') + h('.s-report'));
  }

  private resized(key: SplitKey, base: number, delta: number, span: number): WorklistLayout {
    const value = clampTo(key === 'gridShare' ? base + delta / span : base + delta, SPLIT_LIMITS[key]);
    return { ...this.layout(), [key]: value } as WorklistLayout;
  }

  beginSplit(key: SplitKey): void {
    this.live.set(this.layout());
    this.splitBase = this.layout()[key] as number;
    this.splitSpan = key === 'gridShare' ? this.pairHeight() : 1;
  }

  /** `sign` is +1 when moving the divider towards the end grows the pane that is being sized, -1 when it shrinks it. */
  moveSplit(key: SplitKey, delta: number, sign: 1 | -1): void {
    if (this.live()) this.live.set(this.resized(key, this.splitBase, sign * delta, this.splitSpan));
  }

  endSplit(): void {
    const layout = this.live();
    if (layout) this.saveLayout(layout);
    this.live.set(null);
  }

  nudgeSplit(key: SplitKey, delta: number, sign: 1 | -1): void {
    this.saveLayout(this.resized(key, this.layout()[key] as number, sign * delta, key === 'gridShare' ? this.pairHeight() : 1));
  }

  resetSplit(key: SplitKey): void {
    this.saveLayout({ ...this.layout(), [key]: DEFAULT_LAYOUT[key] });
  }

  resetSections(): void {
    this.prefsService.patch({ worklistOrder: sanitizeSectionOrder(undefined) });
  }

  run(command: 'refresh' | 'import' | 'retrieve' | 'config' | 'open' | 'compare' | 'report' | 'pdf' | 'scp' | 'folder' | 'modify' | 'merge' | 'split' | 'refer' | 'prefs' | 'help'): void {
    const f = this.focused();
    const ctx = this.context();
    const via = (id: string) => {
      if (f && isAway(f)) void this.messages.alert(this.i18n.t('img.retrieveFirst', { server: f.remote!.server }));
      else if (f) this.commands.menuFor(f, ctx).find((m) => m.id === id)?.run?.();
    };
    switch (command) {
      case 'refresh': void this.reload(true); break;
      case 'import': this.commands.openBatchImport(ctx); break;
      case 'config': this.openConfig(); break;
      case 'retrieve': this.openRetrieve(); break;
      case 'open': void this.open('normal'); break;
      case 'compare': void this.open('compare'); break;
      case 'report': this.focusReport(); break;
      case 'pdf': via('pdf'); break;
      case 'scp': via('scp'); break;
      case 'folder': via('folder'); break;
      case 'modify': via('modify'); break;
      case 'merge': via('merge'); break;
      case 'split': via('split'); break;
      case 'refer': via('refer'); break;
      case 'prefs': this.dialog.open(PreferencesDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'help': void this.messages.alert(this.i18n.t('wl.helpBody', { version: this.bridge.info()?.version ?? '', server: this.bridge.info()?.serverUrl ?? '' }), this.i18n.t('common.about')); break;
    }
  }

  private openRetrieve(): void {
    if (!this.canRetrieve()) return;
    const ref = this.dialog.open<boolean>(RetrieveDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' });
    // A server may have been added or changed in there, whether or not anything was retrieved.
    ref.closed.subscribe((arrived) => { if (arrived) void this.reload(true); else void this.searchImageServers(true); });
  }

  // ── Worklist Configuration ─────────────────────────────────────────────────
  showButton(b: ConfigButton): boolean { return !this.config().hiddenButtons.includes(b); }

  showFilter(f: ConfigFilter): boolean { return !this.config().hiddenFilters.includes(f); }

  openConfig(): void {
    const data: WorklistConfigDialogData = { config: this.config(), canImport: this.canImport(), canRetrieve: this.canRetrieve(), chooseColumns: (list) => this.chooseColumns(list) };
    const ref = this.dialog.open<WorklistConfigResult, WorklistConfigDialogData>(WorklistConfigDialogComponent, { data, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' });
    ref.closed.subscribe((chosen) => {
      if (!chosen) return;
      const clean = sanitizeWorklistConfig(chosen);
      this.prefsService.patch({ worklistConfig: sameConfig(clean, DEFAULT_WORKLIST_CONFIG as typeof clean) ? undefined : clean });
      this.search$.next(); // the date range or a hidden filter may change what is listed
    });
  }

  /** The "Enter" key on the selected exam. */
  private enterAction(): void {
    switch (this.config().enterKey) {
      case 'open': void this.open('normal'); break;
      case 'new-old': void this.open('new-old'); break;
      case 'search': void this.reload(true); break;
      default: break;
    }
  }

  rowDoubleClick(): void {
    switch (this.config().doubleClick) {
      case 'open': void this.open('normal'); break;
      case 'new-old': void this.open('new-old'); break;
      default: break;
    }
  }

  rowClick(row: ExamRow, index: number, ev: MouseEvent): void {
    this.select(row, index, ev);
    // "Clicking on an unread exam moves the cursor to the report input": a plain click only (a range or a pick keeps the grid
    // in hand), and only for those who write reports.
    if (this.config().unreadGoesToReport && !ev.shiftKey && !ev.ctrlKey && !ev.metaKey
        && !isAway(row) && this.auth.hasRole('ADMIN', 'RADIOLOGIST') && reportState(row.status) === 'Unread') this.focusReport();
  }

  // ── Report panel ───────────────────────────────────────────────────────────
  focusReport(): void {
    queueMicrotask(() => this.reportBox()?.nativeElement.focus());
  }

  applyTemplate(body: string): void {
    if (!this.canEditReport()) return;
    // The context menu hands over only the text: a structured template is recognised by it, so its impression
    // section still goes to the impression field.
    const template = this.templates().find((t) => t.body === body);
    const next = applyTemplateTo({ content: this.reportText(), impression: this.impression() }, template ?? { body } as ReportTemplate);
    this.reportText.set(next.content);
    this.impression.set(next.impression);
    this.reportDirty.set(true);
  }

  /** Puts text at the caret (end of the report when the preview is showing) and leaves the caret after it. */
  private insertAtCaret(text: string): void {
    const el = this.reportBox()?.nativeElement;
    const current = this.reportText();
    const edit = el ? insertAt(current, text, el.selectionStart, el.selectionEnd) : insertAt(current, text, current.length, current.length);
    this.reportText.set(edit.text);
    this.reportDirty.set(true);
    if (el) setTimeout(() => { el.focus(); el.setSelectionRange(edit.caret, edit.caret); });
  }

  /** `.shortcut` + Tab expands a phrase; Tab does its normal job everywhere else. */
  onReportKey(ev: KeyboardEvent): void {
    if (ev.key !== 'Tab' || ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || !this.canEditReport()) return;
    const el = ev.target as HTMLTextAreaElement;
    if (el.selectionStart !== el.selectionEnd) return;
    const edit = expandMacro(this.reportText(), el.selectionStart, this.authoring.phrases(), this.focused()?.modality);
    if (!edit) return;
    ev.preventDefault();
    this.reportText.set(edit.text);
    this.reportDirty.set(true);
    setTimeout(() => el.setSelectionRange(edit.caret, edit.caret));
  }

  insertPhraseChoice(id: string): void {
    const p = this.authoring.phrases().find((x) => x.id === id);
    if (p && this.canEditReport()) this.insertAtCaret(p.text);
    this.phraseChoice.set('');
  }

  async insertAiFindings(): Promise<void> {
    const f = this.focused();
    if (!f || !this.canEditReport()) return;
    this.reportMsg.set('');
    const r = await this.authoring.aiFindings(f);
    this.afterInsert(r.text, r.gap === 'ai-failed' ? 'rt.aiFailed' : 'rt.noAi');
  }

  async insertMeasurements(): Promise<void> {
    const f = this.focused();
    const user = this.auth.user()?.username;
    if (!f || !user || !this.canEditReport()) return;
    this.reportMsg.set('');
    const r = await this.authoring.measurements(f, user);
    this.afterInsert(r.text, r.gap === 'measurements-failed' ? 'rt.measFailed' : 'rt.noMeas');
  }

  private afterInsert(text: string, missing: TranslationKey): void {
    if (!text) { this.reportMsg.set(this.i18n.t(missing)); return; }
    this.insertAtCaret(text);
    this.reportMsg.set(this.i18n.t('rt.inserted'));
  }

  insertTemplateChoice(id: string): void {
    const t = this.templates().find((x) => x.id === id);
    if (t) this.applyTemplate(t.body);
    this.tplChoice.set('');
  }

  async saveReport(): Promise<void> {
    const f = this.focused();
    if (!f || !this.canEditReport()) return;
    this.reportBusy.set(true);
    try {
      const saved = await firstValueFrom(this.reportsApi.saveReport(f.id, {
        content: this.reportText(), impression: this.impression().trim() || null, baseRevision: this.report()?.revision ?? 0,
      }));
      this.report.set(saved);
      this.reportDirty.set(false);
      this.reportMsg.set(this.i18n.t('wl.saved'));
    } catch (e) {
      this.reportMsg.set(await this.whyNotSaved(e));
    } finally {
      this.reportBusy.set(false);
    }
  }

  private async whyNotSaved(error: unknown): Promise<string> {
    const status = (error as HttpErrorResponse).status;
    if (status === 409) return this.i18n.t('rpt.changed', { clear: this.i18n.t('wl.readingClear') });
    if (status !== 423) return apiError(error, this.i18n, 'wl.saveFailed');
    await this.lock.refresh();
    return this.i18n.t('rpt.lockedBy', { name: this.lock.holder() });
  }

  /** Drops unsaved text and shows the report as the server has it now. */
  reloadReport(): void {
    const exam = this.held();
    if (!exam || !this.canEditReport()) return;
    this.reportText.set(this.report()?.content ?? '');
    this.impression.set(this.report()?.impression ?? '');
    this.reportDirty.set(false);
    this.reportMsg.set('');
    this.loadReport(exam);
  }

  clearReport(): void {
    if (!this.canEditReport()) return;
    this.reportText.set('');
    this.impression.set('');
    this.reportDirty.set(true);
  }

  async confirmReport(): Promise<void> {
    const f = this.focused();
    if (!f) return;
    if (this.reportDirty()) {
      await this.saveReport();
      if (this.reportDirty()) return; // not saved, so there is nothing to sign
    }
    const open = unfilledPlaceholders(this.reportText(), this.impression());
    if (open.length) {
      const list = open.slice(0, 8).join('\n') + (open.length > 8 ? '\n…' : '');
      const go = await this.messages.confirm(this.i18n.t('rt.unfilledQ', { list }), this.i18n.t('rt.unfilledTitle'), this.i18n.t('common.confirm'));
      if (!go) return;
    }
    await this.commands.confirmReport(f, this.context(), this.report()?.revision);
  }

  async addAddendum(): Promise<void> {
    const f = this.focused();
    if (!f || this.report()?.status !== 'SIGNED' || !this.auth.hasRole('ADMIN', 'RADIOLOGIST')) return;
    if (!(await this.lock.claim())) return;
    try {
      const text = await this.messages.prompt(this.i18n.t('wl.addendumPrompt'), this.i18n.t('wl.addendum'));
      if (!text?.trim()) return;
      this.report.set(await firstValueFrom(this.reportsApi.addAddendum(f.id, text.trim())));
      this.reportMsg.set(this.i18n.t('wl.addendumAdded'));
    } catch (e) {
      this.reportMsg.set(apiError(e, this.i18n, 'wl.addendumFailed'));
    } finally {
      this.lock.release();
    }
  }

  // ── Table columns: fit to content, reset, scroll together ──────────────────
  /** Measures text in the font the cells use, so a fitted column shows its widest cell in full. */
  private textMeasure(): (text: string) => number {
    const sample = this.host.nativeElement.querySelector('.gr > span, .gh > span');
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return (t) => t.length * 7;
    ctx.font = sample ? getComputedStyle(sample).font : '11px "Segoe UI", Tahoma, Arial, sans-serif';
    return (t) => ctx.measureText(t).width;
  }

  private columnTexts<T>(heads: readonly ColumnHead<T>[], rows: readonly T[], index: number): string[] {
    const head = heads[index];
    return head ? [`${this.i18n.t(head.label)} ▼`, ...rows.slice(0, MAX_FIT_ROWS).map((r) => head.text(r) ?? '')] : [];
  }

  private tableOf(kind: GridId): { cols: GridColumns; texts: (index: number) => string[] } {
    switch (kind) {
      case 'orders': return { cols: this.orderCols, texts: (i) => this.columnTexts(this.orderVisible(), this.orders(), i) };
      case 'history': return { cols: this.historyCols, texts: (i) => this.columnTexts(this.historyVisible(), this.history(), i) };
      default: return { cols: this.examCols, texts: (i) => this.columnTexts(this.examVisible(), this.rows(), i) };
    }
  }

  /** Double-click on a header edge: the column takes the width of its widest cell, like a spreadsheet. */
  fitColumn(kind: GridId, index: number): void {
    const t = this.tableOf(kind);
    t.cols.fit(index, t.texts(index), this.textMeasure());
  }

  /** Right-click on a header. */
  headerMenu(ev: MouseEvent, kind: GridId): void {
    ev.preventDefault();
    const t = this.tableOf(kind);
    this.menu.open({ x: ev.clientX, y: ev.clientY }, [
      { id: 'fit', label: this.i18n.t('wl.fitColumns'), run: () => t.cols.fitAll(t.texts, this.textMeasure()) },
      ...(kind === 'history' ? [] : [{ id: 'choose', label: this.i18n.t('wl.chooseColumns'), run: () => this.chooseColumns(kind) }]),
      { id: 'reset', label: this.i18n.t('wl.resetColumns'), run: () => t.cols.reset() },
    ]);
  }

  /** Opens the dialog that chooses which columns of a table are shown, and in what order. */
  chooseColumns(kind: GridId): void {
    const t = this.tableOf(kind);
    const heads: ReadonlyArray<{ id: string; label: TranslationKey }> = kind === 'orders' ? this.orderHeads : this.examHeads;
    const data: ColumnsDialogData = { all: GRIDS[kind].columns.map((c) => ({ id: c.id, label: heads.find((h) => h.id === c.id)!.label })), visible: t.cols.columns() };
    const ref = this.dialog.open<ColumnsDialogResult | null | undefined, ColumnsDialogData>(ColumnsDialogComponent, { data, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' });
    ref.closed.subscribe((r) => {
      if (!r) return;
      if ('reset' in r) t.cols.reset();
      else t.cols.setColumns(r.columns);
    });
  }

  /** Keeps a header row over the same columns as the body that scrolls sideways under it. */
  syncHeader(ev: Event, header: HTMLElement): void {
    header.scrollLeft = (ev.target as HTMLElement).scrollLeft;
  }

  resizeLabel(label: TranslationKey): string {
    return this.i18n.t('wl.resizeColumn', { name: this.i18n.t(label) });
  }

  // ── Template helpers for the template ──────────────────────────────────────
  readonly name = displayName;
  readonly when = displayDateTime;
  readonly header = displayStudyHeader;
  readonly stateOf = reportState;

  age(r: ExamRow): string {
    // The platform knows nothing yet about a study that is elsewhere; the other server's answer is all there is.
    if (r.remote) return ageLabel(r.remote.birthDate, r.studyDate ? new Date(r.studyDate) : new Date());
    return this.dicomweb.ageFor(r.studyInstanceUid, r.studyDate);
  }

  readonly away = isAway;

  sex(r: ExamRow): string { return r.remote ? r.remote.sex : this.dicomweb.demographicsFor(r.studyInstanceUid)?.sex ?? ''; }

  /** Percent done of this row's retrieval from another server; null when none is running. */
  fetching(r: ExamRow): number | null {
    return this.remote.retrieving().get(r.studyInstanceUid ?? '') ?? null;
  }

  /** The server a study is on, or how far its retrieval has got. */
  private whereabouts(r: ExamRow): string {
    const percent = this.fetching(r);
    return percent === null ? r.remote!.server : `${r.remote!.server} ${percent}%`;
  }

  close(): void {
    void this.messages.confirm(this.i18n.t('msg.closeQ'), this.i18n.t('common.close'), this.i18n.t('common.close')).then((ok) => { if (ok) void this.bridge.quit(); });
  }

  logout(): void {
    void this.messages.confirm(this.i18n.t('msg.signOutQ'), this.i18n.t('msg.logOff'), this.i18n.t('msg.signOut')).then((ok) => { if (ok) this.auth.logout(); });
  }

  // ── HIS reports ────────────────────────────────────────────────────────────
  readonly hasReport = hasHisReport;

  viewReport(order: HisWorklistItem): void {
    if (!hasHisReport(order)) return;
    this.dialog.open<void, HisReportDialogData>(HisReportDialogComponent, { data: { order }, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop', autoFocus: 'first-tabbable' });
  }

  trackRow = (_: number, r: ExamRow) => r.id;
  trackOrder = (_: number, o: HisWorklistItem) => `${o.orderDate}|${o.orderNumber}|${o.testCode}`;
}
