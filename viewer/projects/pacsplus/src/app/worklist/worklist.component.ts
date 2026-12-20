import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal, viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Dialog } from '@angular/cdk/dialog';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { Subject, debounceTime, firstValueFrom, interval } from 'rxjs';
import type { Department, HisWorklistItem, ReportTemplate, StudySummary } from '@mri/core/models/study.model';
import type { Report } from '@mri/core/models/report.model';
import { DepartmentService, ReportTemplateService, StudyService } from '@mri/core/services/study.service';
import { ReportService } from '@mri/core/services/report.service';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { DicomWebService } from '../core/dicomweb.service';
import { MenuService } from '../ui/menu.service';
import { MessageService } from '../ui/messages.service';
import { IconComponent } from '../ui/icon.component';
import { TitlebarComponent } from '../ui/titlebar.component';
import { MenuItem } from '../ui/menu.model';
import { ExamCommands, ExamMenuContext } from './exam-commands.service';
import { CdrTabComponent } from './cdr-tab.component';
import { PreferencesDialogComponent } from '../ui/preferences-dialog.component';
import { SortSpec, WorklistApi, WorklistQuery } from './worklist-api.service';
import {
  ExamRow, MODALITIES, REPORT_FILTERS, SORT_FIELDS, displayDateTime, displayName, displayStudyHeader, reportState,
} from './exam.model';

type MainTab = 'db' | 'cdr';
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

const PAGE_SIZE = 100;
const ROW_HEIGHT = 20;
const RECENT_KEY = 'pp.recent';
const HISTORY_KEY = 'pp.filter-history';

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

@Component({
  selector: 'pp-worklist',
  standalone: true,
  imports: [FormsModule, ScrollingModule, IconComponent, TitlebarComponent, CdrTabComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  templateUrl: './worklist.component.html',
  styleUrl: './worklist.component.scss',
})
export class WorklistComponent implements OnInit {
  private readonly api = inject(WorklistApi);
  private readonly studies = inject(StudyService);
  private readonly reportsApi = inject(ReportService);
  private readonly templatesApi = inject(ReportTemplateService);
  private readonly departmentsApi = inject(DepartmentService);
  private readonly commands = inject(ExamCommands);
  private readonly menu = inject(MenuService);
  private readonly messages = inject(MessageService);
  private readonly dialog = inject(Dialog);
  private readonly destroyRef = inject(DestroyRef);
  readonly auth = inject(PpAuthService);
  readonly bridge = inject(DesktopBridge);
  readonly dicomweb = inject(DicomWebService);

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
  readonly sorts = signal<SortSpec[]>([{ field: 'receivedAt', dir: 'desc' }, { field: 'patientName', dir: 'asc' }, { field: 'modality', dir: 'asc' }]);
  readonly departments = signal<Department[]>([]);
  readonly templates = signal<ReportTemplate[]>([]);

  readonly rows = signal<ExamRow[]>([]);
  readonly orders = signal<HisWorklistItem[]>([]);
  readonly total = signal(0);
  readonly loading = signal(false);
  readonly error = signal('');
  private page = 0;
  private generation = 0;

  readonly focused = signal<ExamRow | null>(null);
  readonly selectedIds = signal<ReadonlySet<string>>(new Set());
  private anchorIndex = -1;
  readonly focusedIndex = computed(() => {
    const f = this.focused();
    return f ? this.rows().findIndex((r) => r.id === f.id) : -1;
  });
  readonly selection = computed(() => this.rows().filter((r) => this.selectedIds().has(r.id)));

  readonly history = signal<ExamRow[]>([]);
  readonly report = signal<Report | null>(null);
  readonly reportText = signal('');
  readonly impression = signal('');
  readonly reportDirty = signal(false);
  readonly reportBusy = signal(false);

  readonly reportMsg = signal('');
  readonly preview = signal(false);
  readonly tplCategory = signal('*');
  readonly tplKeyword = signal('');
  readonly tplChoice = signal('');

  private readonly refilter = new Subject<void>();
  private readonly search$ = new Subject<void>();

  readonly canEditReport = computed(() => this.auth.hasRole('ADMIN', 'RADIOLOGIST') && this.report()?.status !== 'SIGNED' && this.focused() !== null);
  readonly visibleTemplates = computed(() => {
    const cat = this.tplCategory();
    const kw = this.tplKeyword().trim().toLowerCase();
    return this.templates().filter((t) => (cat === '*' || !t.modality || t.modality === cat) && (!kw || t.name.toLowerCase().includes(kw)));
  });
  readonly title = computed(() => `WORKLIST (Ver : ${this.bridge.info()?.version ?? ''} ) – [ Login : ${this.auth.user()?.username ?? ''} ]`);
  readonly statusText = computed(() => {
    const f = this.focused();
    const idx = this.focusedIndex();
    const exam = this.source() === 'orders' ? this.orders().length : this.total();
    return `** EXAM# : [ ${idx >= 0 ? idx + 1 : 0} / ${exam} ] , SERIES# : [ ${f ? 1 : 0} / ${f?.seriesCount ?? 0} ] , IMAGE# : [ ${f ? 1 : 0} / ${f?.imageCount ?? 0} ] **`;
  });
  readonly canWriteDicom = computed(() => this.auth.hasRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN'));

  constructor() {
    this.refilter.pipe(debounceTime(350), takeUntilDestroyed()).subscribe(() => void this.reload());
    this.search$.pipe(debounceTime(0), takeUntilDestroyed()).subscribe(() => void this.reload());
    interval(30_000).pipe(takeUntilDestroyed()).subscribe(() => this.silentRefresh());
  }

  ngOnInit(): void {
    this.departmentsApi.list().subscribe({ next: (d) => this.departments.set(d), error: () => undefined });
    this.templatesApi.list().subscribe({ next: (t) => this.templates.set(t), error: () => undefined });
    void this.reload();
  }

  // ── Filters ────────────────────────────────────────────────────────────────
  private defaultFilters(): Filters {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - 30);
    return {
      patientId: '', patientName: '', modality: '', studyDesc: '', report: '', priority: '', accession: '', dept: '',
      dateOn: true, fromOn: true, toOn: true, from: isoDay(from), to: isoDay(to), search: '',
    };
  }

  setFilter<K extends keyof Filters>(key: K, value: Filters[K], immediate = false): void {
    this.filters.update((f) => ({ ...f, [key]: value }));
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
      : [{ label: '(no history)', disabled: true }];
    this.menu.open(ev.currentTarget as HTMLElement, [{ label: '(clear)', run: () => this.setFilter(key, '' as never, true) }, { separator: true }, ...menu], { below: true });
  }

  choice(key: 'modality' | 'report' | 'priority' | 'dept', ev: MouseEvent): void {
    const f = this.filters();
    let entries: { label: string; value: string }[];
    switch (key) {
      case 'modality': entries = this.modalities.map((m) => ({ label: m, value: m })); break;
      case 'report': entries = this.reportFilters.map((r) => ({ label: r.label, value: r.statuses })); break;
      case 'priority': entries = this.priorities.map((p) => ({ label: p, value: p })); break;
      default: entries = this.departments().map((d) => ({ label: d.name, value: d.id }));
    }
    this.menu.open(ev.currentTarget as HTMLElement,
      [{ label: '(all)', checked: !f[key], run: () => this.setFilter(key, '', true) }, { separator: true },
        ...entries.map((e) => ({ label: e.label, checked: f[key] === e.value, run: () => this.setFilter(key, e.value, true) }))], { below: true });
  }

  choiceLabel(key: 'report' | 'dept'): string {
    const v = this.filters()[key];
    if (!v) return '';
    return key === 'report' ? this.reportFilters.find((r) => r.statuses === v)?.label ?? '' : this.departments().find((d) => d.id === v)?.name ?? '';
  }

  // ── Loading ────────────────────────────────────────────────────────────────
  private buildQuery(page: number): WorklistQuery {
    const f = this.filters();
    const q = f.search.trim() || f.patientId.trim() || f.patientName.trim() || f.accession.trim() || f.studyDesc.trim();
    return {
      q: q || undefined,
      status: f.report || undefined,
      modality: f.modality || undefined,
      priority: f.priority || undefined,
      departmentId: f.dept || undefined,
      fromDate: f.dateOn && f.fromOn ? f.from : undefined,
      toDate: f.dateOn && f.toOn ? f.to : undefined,
      page, size: PAGE_SIZE, sorts: this.sorts(),
    };
  }

  /** Text filters the API cannot express are applied to the rows that arrive. */
  private matchesLocalFilters(r: ExamRow): boolean {
    const f = this.filters();
    const has = (hay: string | null, needle: string) => !needle.trim() || (hay ?? '').toLowerCase().includes(needle.trim().toLowerCase());
    return has(r.patientId, f.patientId) && has(r.patientName?.replace(/\^/g, ' ') ?? '', f.patientName) && has(r.description, f.studyDesc);
  }

  async reload(): Promise<void> {
    const gen = ++this.generation;
    this.page = 0;
    this.error.set('');
    const f = this.filters();
    for (const k of ['patientId', 'patientName', 'studyDesc', 'accession'] as const) this.remember(k, f[k]);
    if (f.search) this.remember('search', f.search);

    if (this.source() === 'orders') return this.loadOrders(gen);
    if (this.source() === 'local') return this.loadLocal(gen);

    this.loading.set(true);
    try {
      const res = await firstValueFrom(this.api.query(this.buildQuery(0)));
      if (gen !== this.generation) return;
      this.rows.set(res.content.filter((r) => this.matchesLocalFilters(r)));
      this.total.set(res.totalElements);
      this.restoreFocus();
    } catch {
      if (gen === this.generation) this.error.set('The worklist could not be loaded.');
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  async loadMore(): Promise<void> {
    if (this.source() !== 'his' || this.loading() || this.rows().length >= this.total()) return;
    const gen = this.generation;
    this.loading.set(true);
    try {
      const res = await firstValueFrom(this.api.query(this.buildQuery(this.page + 1)));
      if (gen !== this.generation) return;
      this.page++;
      this.rows.update((r) => [...r, ...res.content.filter((x) => this.matchesLocalFilters(x) && !r.some((y) => y.id === x.id))]);
    } catch { /* keep what is shown */ } finally {
      this.loading.set(false);
    }
  }

  onScrolled(): void {
    const vp = this.viewport();
    if (!vp) return;
    if (vp.getRenderedRange().end >= this.rows().length - 20) void this.loadMore();
  }

  private silentRefresh(): void {
    if (this.tab() !== 'db' || this.source() !== 'his' || this.loading()) return;
    const vp = this.viewport();
    if (vp && vp.measureScrollOffset() > ROW_HEIGHT * 3) return; // do not disturb a user who is scrolled down
    firstValueFrom(this.api.query(this.buildQuery(0))).then((res) => {
      if (this.page !== 0) return;
      const incoming = res.content.filter((r) => this.matchesLocalFilters(r));
      const cur = this.rows();
      const changed = incoming.length !== Math.min(cur.length, incoming.length) || incoming.some((r, i) => cur[i]?.id !== r.id || cur[i]?.status !== r.status || cur[i]?.seriesCount !== r.seriesCount);
      if (changed || res.totalElements !== this.total()) {
        this.rows.set(incoming);
        this.total.set(res.totalElements);
        this.restoreFocus();
      }
    }).catch(() => undefined);
  }

  private async loadOrders(gen: number): Promise<void> {
    this.loading.set(true);
    try {
      const f = this.filters();
      const page = await firstValueFrom(this.studies.getHisWorklist(f.dateOn && f.toOn ? f.to : undefined));
      if (gen !== this.generation) return;
      const needle = (f.search || f.patientName || f.patientId).trim().toLowerCase();
      const list = page.content.filter((o) => (!f.modality || o.modality === f.modality)
        && (!needle || `${o.patientName} ${o.medicalRecordNumber} ${o.serviceName}`.toLowerCase().includes(needle)));
      this.orders.set(list);
      this.total.set(list.length);
      this.rows.set([]);
      if (!page.hisAvailable) this.error.set('The hospital information system is not reachable.');
    } catch {
      if (gen === this.generation) this.error.set('The HIS orders could not be loaded.');
    } finally {
      if (gen === this.generation) this.loading.set(false);
    }
  }

  private async loadLocal(gen: number): Promise<void> {
    this.loading.set(true);
    try {
      const ids = this.recentIds();
      const list = (await Promise.all(ids.map((id) => firstValueFrom(this.studies.getStudy(id)).catch(() => null))))
        .filter((s): s is NonNullable<typeof s> => s !== null);
      if (gen !== this.generation) return;
      this.rows.set(list.filter((r) => this.matchesLocalFilters(r)));
      this.total.set(this.rows().length);
      this.restoreFocus();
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

  setSource(s: Source | 'backup'): void {
    if (s === 'backup') { this.tab.set('cdr'); return; }
    this.source.set(s);
    this.focused.set(null);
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
      next.has(row.id) ? next.delete(row.id) : next.add(row.id);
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
    this.report.set(null);
    this.reportText.set('');
    this.impression.set('');
    this.reportDirty.set(false);
    this.reportMsg.set('');
    this.preview.set(false);
    this.history.set([]);
    if (!row) return;
    this.reportsApi.getReport(row.id).subscribe({
      next: (r) => {
        if (this.focused()?.id !== row.id) return;
        this.report.set(r);
        this.reportText.set(r?.content ?? '');
        this.impression.set(r?.impression ?? '');
      },
      error: () => undefined,
    });
    if (row.patientId) {
      this.api.query({ patientId: row.patientId, page: 0, size: 50, sorts: [{ field: 'receivedAt', dir: 'desc' }] })
        .subscribe({ next: (p) => { if (this.focused()?.id === row.id) this.history.set(p.content); }, error: () => undefined });
    }
  }

  private restoreFocus(): void {
    const f = this.focused();
    if (!f) return;
    const still = this.rows().find((r) => r.id === f.id);
    if (!still) { this.focused.set(null); this.selectedIds.set(new Set()); return; }
    this.focused.set(still);
  }

  selectHistory(row: ExamRow): void {
    this.focused.update(() => row);
    this.selectedIds.set(new Set([row.id]));
    this.report.set(null);
    this.reportsApi.getReport(row.id).subscribe({ next: (r) => { this.report.set(r); this.reportText.set(r?.content ?? ''); this.impression.set(r?.impression ?? ''); }, error: () => undefined });
  }

  @HostListener('window:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    if (this.tab() !== 'db') return;
    const target = ev.target as HTMLElement;
    const typing = target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
    if (ev.key === 'F5') { ev.preventDefault(); void this.reload(); return; }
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
      void this.open('normal');
    } else if (ev.key === 'F2' && i >= 0) {
      ev.preventDefault();
      this.focusReport();
    }
  }

  // ── Commands ───────────────────────────────────────────────────────────────
  private context(): ExamMenuContext {
    return {
      selection: this.selection(),
      reload: () => void this.reload(),
      focusReport: () => this.focusReport(),
      templates: () => this.templates().map((t) => ({ name: t.name, body: t.body })),
      applyTemplate: (body) => this.applyTemplate(body),
      rememberOpened: this.rememberOpened,
    };
  }

  open(mode: 'normal' | 'compare' | 'new-old' | 'key-image'): Promise<void> {
    const sel = this.selection().length ? this.selection() : this.focused() ? [this.focused() as ExamRow] : [];
    return this.commands.openExam(sel, mode, this.context());
  }

  rowMenu(ev: MouseEvent, row: ExamRow, index: number): void {
    ev.preventDefault();
    if (!this.selectedIds().has(row.id)) this.select(row, index);
    this.menu.open({ x: ev.clientX, y: ev.clientY }, this.commands.menuFor(row, this.context()));
  }

  run(command: 'refresh' | 'open' | 'compare' | 'report' | 'pdf' | 'scp' | 'folder' | 'modify' | 'merge' | 'split' | 'refer' | 'prefs' | 'help'): void {
    const f = this.focused();
    const ctx = this.context();
    const via = (label: string) => f && this.commands.menuFor(f, ctx).find((m) => m.label === label)?.run?.();
    switch (command) {
      case 'refresh': void this.reload(); break;
      case 'open': void this.open('normal'); break;
      case 'compare': void this.open('compare'); break;
      case 'report': this.focusReport(); break;
      case 'pdf': via('Report Print'); break;
      case 'scp': via('Send To DICOM Storage SCP...'); break;
      case 'folder': via('Send To Local/Conference Folder...'); break;
      case 'modify': via('Modify Exam...'); break;
      case 'merge': via('Merge Exam...'); break;
      case 'split': via('Split Exam...'); break;
      case 'refer': via('Refer To...'); break;
      case 'prefs': this.dialog.open(PreferencesDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' }); break;
      case 'help': void this.messages.alert(`MNH PACS worklist\nVersion ${this.bridge.info()?.version ?? ''}\nServer: ${this.bridge.info()?.serverUrl ?? ''}\n\nDouble-click or press Enter to open an exam. Right-click for more actions. F5 refreshes.`, 'About'); break;
    }
  }

  // ── Report panel ───────────────────────────────────────────────────────────
  focusReport(): void {
    queueMicrotask(() => this.reportBox()?.nativeElement.focus());
  }

  applyTemplate(body: string): void {
    if (!this.canEditReport()) return;
    this.reportText.update((t) => (t.trim() ? `${t.replace(/\s+$/, '')}\n\n${body}` : body));
    this.reportDirty.set(true);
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
      const saved = await firstValueFrom(this.reportsApi.saveReport(f.id, { content: this.reportText(), impression: this.impression().trim() || null }));
      this.report.set(saved);
      this.reportDirty.set(false);
      this.reportMsg.set('Saved');
    } catch {
      this.reportMsg.set('Could not save the report');
    } finally {
      this.reportBusy.set(false);
    }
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
    if (this.reportDirty()) await this.saveReport();
    await this.commands.confirmReport(f, this.context());
  }

  async addAddendum(): Promise<void> {
    const f = this.focused();
    if (!f || this.report()?.status !== 'SIGNED' || !this.auth.hasRole('ADMIN', 'RADIOLOGIST')) return;
    const text = await this.messages.prompt('Addendum text (added to the signed report, the original stays unchanged):', 'Addendum');
    if (!text?.trim()) return;
    try {
      this.report.set(await firstValueFrom(this.reportsApi.addAddendum(f.id, text.trim())));
      this.reportMsg.set('Addendum added');
    } catch { this.reportMsg.set('Could not add the addendum'); }
  }

  // ── Template helpers for the template ──────────────────────────────────────
  readonly name = displayName;
  readonly when = displayDateTime;
  readonly header = displayStudyHeader;
  readonly stateOf = reportState;

  age(r: ExamRow): string { return this.dicomweb.ageFor(r.studyInstanceUid, r.studyDate); }
  sex(r: ExamRow): string { return this.dicomweb.demographicsFor(r.studyInstanceUid)?.sex ?? ''; }

  close(): void {
    void this.messages.confirm('Close the PACS client?', 'Close', 'Close').then((ok) => { if (ok) void this.bridge.quit(); });
  }

  logout(): void {
    void this.messages.confirm('Sign out of the PACS?', 'Log off', 'Sign out').then((ok) => { if (ok) this.auth.logout(); });
  }

  trackRow = (_: number, r: ExamRow) => r.id;
  trackOrder = (_: number, o: HisWorklistItem) => o.orderNumber;
}
