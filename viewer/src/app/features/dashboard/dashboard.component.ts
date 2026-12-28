import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { Observable, catchError, forkJoin, interval, map, of } from 'rxjs';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';

import { StudyService } from '../../core/services/study.service';
import { UserService } from '../../core/services/user.service';
import { AuthService } from '../../core/auth/auth.service';
import { hasAccess } from '../../core/auth/feature-access';
import { AnalysisService } from '../../core/services/analysis.service';
import { HisWorklistStateService } from '../../core/services/his-worklist-state.service';
import { StudyStatus, StudySummary, HisWorklistItem } from '../../core/models/study.model';
import { UserSummary } from '../../core/models/user.model';
import { ModelVersion } from '../../core/models/analysis.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

import { BarChartComponent, BarSeries } from './widgets/bar-chart.component';
import { DonutChartComponent, DonutSegment } from './widgets/donut-chart.component';
import { AreaChartComponent } from './widgets/area-chart.component';
import { SparklineComponent } from './widgets/sparkline.component';
import { RingProgressComponent } from './widgets/ring-progress.component';

/** How many of the most recent studies are pulled to build the charts. */
const SAMPLE_SIZE = 500;
/** Auto-refresh period for the dashboard (ms). */
const REFRESH_MS = 60_000;

const STATUSES: StudyStatus[] = [
  'PROCESSING', 'RECEIVED', 'ASSIGNED', 'IN_PROGRESS', 'IN_REVIEW',
  'ANALYSIS_PENDING', 'PENDING_REVIEW', 'REPORTED', 'FAILED',
];

/** Same labels/colours as the worklist status badge, so the two pages agree. */
const STATUS_META: Record<StudyStatus, { label: string; color: string }> = {
  PROCESSING:       { label: 'Retrieving',     color: '#ff9800' },
  RECEIVED:         { label: 'Received',       color: '#42a5f5' },
  ASSIGNED:         { label: 'Assigned',       color: '#ffa726' },
  IN_PROGRESS:      { label: 'Scanning',       color: '#ff6f00' },
  IN_REVIEW:        { label: 'In Review',      color: '#5c6bc0' },
  ANALYSIS_PENDING: { label: 'AI Pending',     color: '#ab47bc' },
  PENDING_REVIEW:   { label: 'Pending Review', color: '#26a69a' },
  REPORTED:         { label: 'Reported',       color: '#66bb6a' },
  FAILED:           { label: 'Failed',         color: '#ef5350' },
};

/** cdk-admin bar colours, in order. */
const SERIES_COLORS = ['#7986CB', '#64B5F6', '#4DB6AC', '#81C784'];

interface DashCard {
  title: string;
  icon: string;
  value: number | null;
  dark: string;
  light: string;
}

interface DashboardData {
  total: number | null;
  byStatus: Record<string, number | null>;
  sample: StudySummary[] | null;
  users: UserSummary[] | null;
  models: ModelVersion[] | null;
}

@Component({
    selector: 'app-dashboard',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [
        CommonModule,
        RouterLink,
        MatIconModule,
        MatButtonModule,
        MatTooltipModule,
        MatProgressBarModule,
        StatusBadgeComponent,
        BarChartComponent,
        DonutChartComponent,
        AreaChartComponent,
        SparklineComponent,
        RingProgressComponent,
    ],
    templateUrl: './dashboard.component.html',
    styleUrl: './dashboard.component.scss'
})
export class DashboardComponent implements OnInit {
  private readonly studyService = inject(StudyService);
  private readonly userService = inject(UserService);
  private readonly auth = inject(AuthService);
  private readonly analysisService = inject(AnalysisService);
  private readonly hisState = inject(HisWorklistStateService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly lastUpdated = signal<Date | null>(null);
  private readonly data = signal<DashboardData | null>(null);

  // ── HIS (Jeeva) live orders ────────────────────────────────────────────────
  readonly hisItems   = signal<HisWorklistItem[]>([]);
  readonly hisLoading = signal(false);

  readonly hisStat = computed(() => {
    const items = this.hisItems();
    return {
      total:              items.length,
      pending:            items.filter(i => i.orderStatus === 'P').length,
      accepted:           items.filter(i => i.orderStatus === 'A').length,
      reportedOrVerified: items.filter(i => i.orderStatus === 'R' || i.orderStatus === 'V').length,
    };
  });

  readonly hisByModality = computed(() => {
    const counts = new Map<string, number>();
    for (const item of this.hisItems()) {
      counts.set(item.modality, (counts.get(item.modality) ?? 0) + 1);
    }
    return [...counts.entries()]
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => b.count - a.count);
  });

  // ── Raw slices ─────────────────────────────────────────────────────────────
  readonly sample = computed(() => this.data()?.sample ?? []);
  readonly total = computed(() => this.data()?.total ?? this.data()?.sample?.length ?? null);
  readonly sampleIsPartial = computed(() => {
    const t = this.total();
    return t != null && t > this.sample().length;
  });

  private count(...statuses: StudyStatus[]): number | null {
    const by = this.data()?.byStatus;
    if (!by) return null;
    let sum = 0;
    let any = false;
    for (const s of statuses) {
      const v = by[s];
      if (v != null) { sum += v; any = true; }
    }
    return any ? sum : null;
  }

  // ── Row 1: split KPI cards ─────────────────────────────────────────────────
  readonly cards = computed<DashCard[]>(() => [
    { title: 'TOTAL STUDIES',   icon: 'photo_library',   value: this.total(),
      dark: '#5C6BC0', light: '#7986CB' },
    { title: 'AWAITING REPORT', icon: 'pending_actions',
      value: this.count('RECEIVED', 'ASSIGNED', 'IN_REVIEW', 'PENDING_REVIEW'),
      dark: '#42A5F5', light: '#64B5F6' },
    { title: 'AI ANALYSIS',     icon: 'psychology',      value: this.count('ANALYSIS_PENDING'),
      dark: '#26A69A', light: '#4DB6AC' },
    { title: 'REPORTED',        icon: 'task_alt',        value: this.count('REPORTED'),
      dark: '#66BB6A', light: '#81C784' },
  ]);

  // ── Row 2: studies per month (grouped by modality) ─────────────────────────
  private readonly last8Months = computed(() => lastMonths(8));

  readonly monthlySeries = computed<BarSeries[]>(() => {
    const months = this.last8Months();
    const studies = this.sample();
    const modalities = topModalities(studies, 3);
    const hasOther = studies.some((s) => !modalities.includes(normModality(s.modality)));
    const names = hasOther ? [...modalities, 'Other'] : modalities;
    if (names.length === 0) names.push('Studies');

    return names.map((name, i) => ({
      name,
      color: SERIES_COLORS[i % SERIES_COLORS.length],
      values: months.map((m) =>
        studies.filter((s) => {
          if (monthKey(s.receivedAt) !== m.key) return false;
          const mod = normModality(s.modality);
          if (name === 'Studies') return true;
          return name === 'Other' ? !modalities.includes(mod) : mod === name;
        }).length,
      ),
    }));
  });
  readonly monthLabels8 = computed(() => this.last8Months().map((m) => m.label));

  // ── Row 2: status doughnut ─────────────────────────────────────────────────
  readonly statusSegments = computed<DonutSegment[]>(() =>
    STATUSES.map((s) => ({
      label: STATUS_META[s].label,
      color: STATUS_META[s].color,
      value: this.data()?.byStatus[s] ?? 0,
    })).filter((s) => s.value > 0),
  );

  // ── Row 2: "today" tile (in place of the weather tile) ─────────────────────
  readonly today = new Date();
  readonly todayStudies = computed(() =>
    this.sample().filter((s) => isSameDay(s.receivedAt, this.today)),
  );
  readonly todayImages = computed(() =>
    this.todayStudies().reduce((sum, s) => sum + (s.imageCount ?? 0), 0),
  );

  // ── Row 3: images archived per month ───────────────────────────────────────
  private readonly last10Months = computed(() => lastMonths(10));
  readonly monthLabels10 = computed(() => this.last10Months().map((m) => m.label));
  readonly imagesPerMonth = computed(() =>
    this.last10Months().map((m) =>
      this.sample()
        .filter((s) => monthKey(s.receivedAt) === m.key)
        .reduce((sum, s) => sum + (s.imageCount ?? 0), 0),
    ),
  );

  // ── Row 3: "share value" tile → images in PACS + 14-day sparkline ──────────
  readonly totalImages = computed(() =>
    this.sample().reduce((sum, s) => sum + (s.imageCount ?? 0), 0),
  );
  private readonly last14Days = computed(() => lastDays(14));
  readonly dayLabels14 = computed(() => this.last14Days().map((d) => d.label));
  readonly studiesPerDay = computed(() =>
    this.last14Days().map((d) => this.sample().filter((s) => isSameDay(s.receivedAt, d.date)).length),
  );

  // ── Row 4: progress rings ──────────────────────────────────────────────────
  readonly rings = computed(() => {
    const total = this.total();
    const users = this.data()?.users ?? null;
    const models = this.data()?.models ?? null;
    return [
      {
        title: 'REPORTED',
        current: this.count('REPORTED'), max: total,
        caption: 'Signed reports out of all studies',
        box: '#7986CB', track: '#FFF968', ring: '#B1A7FF',
      },
      {
        title: 'IN PROGRESS',
        current: this.count('ASSIGNED', 'IN_REVIEW', 'ANALYSIS_PENDING', 'PENDING_REVIEW'), max: total,
        caption: 'Assigned, in review or with AI',
        box: '#42A5F5', track: '#FFE268', ring: '#A7C1FF',
      },
      {
        title: 'ACTIVE USERS',
        current: users ? users.filter((u) => u.active).length : null,
        max: users ? users.length : null,
        caption: users ? 'Enabled accounts' : 'Admin access required',
        box: '#26A69A', track: '#FFC368', ring: '#A7F0FF',
      },
      {
        title: 'APPROVED MODELS',
        current: models ? models.filter((m) => m.status === 'APPROVED').length : null,
        max: models ? models.length : null,
        caption: models ? 'AI models cleared for use' : 'No access to model registry',
        box: '#26C6DA', track: '#FFCF68', ring: '#A7DEFF',
      },
    ];
  });

  // ── Row 5: modality report + recent studies ────────────────────────────────
  readonly modalityRows = computed(() => {
    const studies = this.sample();
    const n = studies.length;
    const counts = new Map<string, { studies: number; images: number }>();
    for (const s of studies) {
      const key = normModality(s.modality);
      const row = counts.get(key) ?? { studies: 0, images: 0 };
      row.studies += 1;
      row.images += s.imageCount ?? 0;
      counts.set(key, row);
    }
    return [...counts.entries()]
      .map(([modality, r]) => ({
        modality,
        studies: r.studies,
        images: r.images,
        percent: n > 0 ? (r.studies / n) * 100 : 0,
      }))
      .sort((a, b) => b.studies - a.studies);
  });

  readonly recentStudies = computed(() => this.sample().slice(0, 10));
  readonly hasMoreStudies = computed(() => (this.total() ?? 0) > 10);

  // ── Lifecycle ──────────────────────────────────────────────────────────────
  ngOnInit(): void {
    this.load();
    this.loadHis();
    interval(REFRESH_MS)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { this.load(true); this.loadHis(); });
  }

  loadHis(): void {
    this.hisLoading.set(true);
    this.studyService.getHisWorklist()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.hisItems.set(data.content);
          this.hisState.items.set(data.content);
          this.hisLoading.set(false);
        },
        error: () => this.hisLoading.set(false),
      });
  }

  load(silent = false): void {
    if (!silent) this.loading.set(true);
    this.error.set(null);

    const countFor = (status?: StudyStatus): Observable<number | null> =>
      this.studyService.getWorklist({ status, page: 0, size: 1 }).pipe(
        map((w) => w.totalElements),
        catchError(() => of(null)),
      );

    const byStatus$ = forkJoin(
      Object.fromEntries(STATUSES.map((s) => [s, countFor(s)])) as Record<string, Observable<number | null>>,
    );

    forkJoin({
      total: countFor(),
      byStatus: byStatus$,
      sample: this.studyService
        .getWorklist({ page: 0, size: SAMPLE_SIZE, sort: 'receivedAt,desc' })
        .pipe(map((w) => w.content ?? []), catchError(() => of(null))),
      // Only administrators may list accounts; others get the "Admin access required" card without a refused call.
      users: hasAccess(this.auth.currentUser()?.roles, 'user_management')
        ? this.userService.listUsers().pipe(catchError(() => of(null)))
        : of(null),
      models: this.analysisService.listModelVersions().pipe(catchError(() => of(null))),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.data.set(res);
          if (res.total == null && res.sample == null) {
            this.error.set('Could not reach the study service. Showing no data.');
          }
          this.lastUpdated.set(new Date());
          this.loading.set(false);
        },
        error: () => {
          this.error.set('Failed to load dashboard data.');
          this.loading.set(false);
        },
      });
  }

  openStudy(study: StudySummary): void {
    this.router.navigate(['/viewer', study.id]);
  }

  trackById(_: number, s: StudySummary): string {
    return s.id;
  }
}

// ── Date helpers (local time) ────────────────────────────────────────────────

function monthKey(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${d.getMonth()}`;
}

function lastMonths(n: number): { key: string; label: string }[] {
  const now = new Date();
  const out: { key: string; label: string }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    out.push({
      key: `${d.getFullYear()}-${d.getMonth()}`,
      label: d.toLocaleString('en-GB', { month: 'short' }),
    });
  }
  return out;
}

function lastDays(n: number): { date: Date; label: string }[] {
  const now = new Date();
  const out: { date: Date; label: string }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    out.push({ date: d, label: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) });
  }
  return out;
}

function isSameDay(iso: string | null | undefined, day: Date): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return (
    d.getFullYear() === day.getFullYear() &&
    d.getMonth() === day.getMonth() &&
    d.getDate() === day.getDate()
  );
}

// ── Modality helpers ─────────────────────────────────────────────────────────

function normModality(m: string | null | undefined): string {
  const v = (m ?? '').trim().toUpperCase();
  return v || 'Unknown';
}

function topModalities(studies: StudySummary[], n: number): string[] {
  const counts = new Map<string, number>();
  for (const s of studies) {
    const k = normModality(s.modality);
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k]) => k);
}
