import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import { apiError } from '../core/api-error';
import { MenuService } from '../ui/menu.service';
import { BackupApi, BackupKind, BackupRun, BackupScope, BackupView } from './backup.api';
import { dateTime, kindName, scheduleText, sizeText, tookText, warnings } from './backup-text';
import { BackupSettingsDialogComponent, BackupSettingsResult } from './backup-settings-dialog.component';

/** While a run is waiting or going on, the screen follows it. */
export const FOLLOW_EVERY_MS = 20_000;

/**
 * The Backup tab: how safe the data is, what runs when, and what happened. The worklist's toolbar (refresh, back up
 * now, settings gear) calls `load`, `chooseRun` and `openSettings`.
 */
@Component({
    selector: 'pp-backup-tab',
    imports: [TPipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
    @if (error(); as message) {
      <div class="banner bad" role="alert">{{ message }}</div>
    }
    @if (notice(); as message) {
      <div class="banner ok" role="status">{{ message }}</div>
    }
    @if (view(); as v) {
      @if (activity(); as doing) { <div class="banner ok" role="status">{{ doing }}</div> }
      @for (w of problems(); track w) { <div class="banner warn">{{ w }}</div> }

      <div class="cards">
        <section class="card" data-card="service">
          <h3>{{ 'bk.service' | t }}</h3>
          <p class="big" [class.good]="v.agentOnline" [class.poor]="!v.agentOnline">{{ (v.agentOnline ? 'bk.serviceOn' : 'bk.serviceOff') | t }}</p>
          <p>{{ seen() }}</p>
          @if (free()) { <p>{{ free() }}</p> }
        </section>
        @for (plan of plans(); track plan.kind) {
          <section class="card" [attr.data-card]="plan.kind">
            <h3>{{ plan.name }}</h3>
            <p class="big">{{ plan.schedule }}</p>
            <p>{{ plan.next }}</p>
            <p>{{ plan.last }}</p>
          </section>
        }
        <section class="card" data-card="protection">
          <h3>{{ 'bk.protection' | t }}</h3>
          @if (v.agentOnline) {
            <p class="big">{{ (v.status.encrypted ? 'bk.encrypted' : 'bk.notEncrypted') | t }}</p>
            <p>{{ offsite() }}</p>
          } @else {
            <p class="big">{{ 'bk.unknown' | t }}</p>
          }
        </section>
      </div>

      <h3 class="history">{{ 'bk.history' | t }}</h3>
      @if (rows().length) {
        <table>
          <thead>
            <tr>
              <th>{{ 'bk.colStarted' | t }}</th><th>{{ 'bk.colWhat' | t }}</th><th>{{ 'bk.colHow' | t }}</th>
              <th>{{ 'bk.colResult' | t }}</th><th class="num">{{ 'bk.colSize' | t }}</th><th class="num">{{ 'bk.colTook' | t }}</th>
              <th>{{ 'bk.colNote' | t }}</th>
            </tr>
          </thead>
          <tbody>
            @for (row of rows(); track row.id + row.what) {
              <tr [class.failed]="row.failed">
                <td>{{ row.started }}</td><td>{{ row.what }}</td><td>{{ row.how }}</td><td class="result">{{ row.result }}</td>
                <td class="num">{{ row.size }}</td><td class="num">{{ row.took }}</td><td>{{ row.note }}</td>
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <p class="empty">{{ emptyReason() }}</p>
      }
    } @else if (loading()) {
      <p class="empty">{{ 'bk.loading' | t }}</p>
    }
  `,
    styles: [`
    :host { display: block; overflow: auto; padding: 8px 10px 16px; background: var(--pp-bg-panel); min-height: 0; }
    .banner { border: 1px solid; padding: 6px 10px; margin-bottom: 6px; background: var(--pp-bg-input); }
    .banner.warn { border-color: var(--pp-warn); color: var(--pp-warn); }
    .banner.bad { border-color: var(--pp-danger); color: #ffb4b1; }
    .banner.ok { border-color: var(--pp-accent); }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 8px; margin: 4px 0 10px; }
    .card { background: var(--pp-bg-input); border: 1px solid var(--pp-border); box-shadow: var(--pp-bevel-out-soft); padding: 8px 12px 10px; }
    .card h3 { margin: 0 0 4px; font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--pp-text-dim); }
    .card p { margin: 2px 0; }
    .big { font-size: 14px; }
    .good { color: #7fd67f; } .poor { color: #ff8a80; }
    .history { margin: 6px 0; font-size: 12px; }
    table { width: 100%; border-collapse: collapse; background: var(--pp-bg-input); }
    th { background: var(--pp-bg-header); text-align: left; font-weight: 600; }
    th, td { padding: 3px 8px; border-bottom: 1px solid var(--pp-border); vertical-align: top; }
    .num { text-align: right; white-space: nowrap; }
    tr.failed .result { color: #ff8a80; font-weight: 600; }
    .empty { margin: 8px 2px; }
  `]
})
export class BackupTabComponent {
  private readonly api = inject(BackupApi);
  private readonly i18n = inject(I18nService);
  private readonly dialog = inject(Dialog);
  private readonly menu = inject(MenuService);

  readonly view = signal<BackupView | null>(null);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly notice = signal<string | null>(null);

  readonly problems = computed(() => {
    const v = this.view();
    return v ? warnings(v, this.i18n.t) : [];
  });
  readonly activity = computed(() => {
    const v = this.view();
    if (v?.status.running) return this.i18n.t('bk.running', { what: kindName(v.status.running.what, this.i18n.t) });
    return v?.pending ? this.i18n.t('bk.waiting', { what: kindName(v.pending.what, this.i18n.t) }) : null;
  });
  readonly seen = computed(() => this.i18n.t('bk.seen', { when: this.when(this.view()?.status.agentSeenAt) }));
  readonly free = computed(() => {
    const size = sizeText(this.view()?.status.freeBytes);
    return size ? this.i18n.t('bk.free', { size }) : '';
  });
  readonly offsite = computed(() => {
    const at = this.view()?.status.offsiteFetchedAt;
    return at ? this.i18n.t('bk.offsite', { when: this.when(at) }) : this.i18n.t('bk.noOffsite');
  });
  readonly plans = computed(() => {
    const v = this.view();
    if (!v) return [];
    return (['records', 'images'] as const).map((kind: BackupKind) => {
      const state = v.status.plans[kind];
      return {
        kind,
        name: kindName(kind, this.i18n.t),
        schedule: scheduleText(v.config[kind], this.i18n.t, this.i18n.lang()),
        next: !v.config[kind].enabled || !v.agentOnline ? ''
          : state?.nextRunAt ? this.i18n.t('bk.next', { when: this.when(state.nextRunAt) }) : this.i18n.t('bk.nextSoon'),
        last: this.i18n.t('bk.last', { when: this.when(state?.lastSuccessAt) }),
      };
    });
  });
  readonly rows = computed(() => (this.view()?.status.runs ?? []).map((run: BackupRun) => ({
    id: run.id,
    failed: run.status === 'FAILED',
    started: this.when(run.startedAt),
    what: kindName(run.what, this.i18n.t),
    how: run.trigger === 'MANUAL' ? run.requestedBy ?? this.i18n.t('bk.manual') : this.i18n.t('bk.scheduled'),
    result: this.i18n.t(run.status === 'FAILED' ? 'bk.failed' : 'bk.ok'),
    size: sizeText(run.sizeBytes),
    took: tookText(run, this.i18n.t),
    note: run.message ?? '',
  })));
  /** Why the history is empty and what to do about it: never a bare "no results". */
  readonly emptyReason = computed(() => {
    const v = this.view();
    if (!v) return '';
    if (!v.agentOnline) return this.i18n.t('bk.emptyAgent');
    const next = (['records', 'images'] as const)
      .filter((k) => v.config[k].enabled)
      .map((k) => v.status.plans[k]?.nextRunAt)
      .filter((x): x is string => !!x)
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
    return next ? this.i18n.t('bk.emptyWait', { when: this.when(next) }) : this.i18n.t('bk.emptyNoPlan');
  });

  constructor() {
    this.load();
    const timer = setInterval(() => {
      const v = this.view();
      if (v?.pending || v?.status.running) this.load();
    }, FOLLOW_EVERY_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  load(): void {
    this.loading.set(true);
    this.notice.set(null);
    this.api.view().subscribe({
      next: (view) => {
        this.loading.set(false);
        this.error.set(null);
        this.view.set(view);
      },
      error: (e) => {
        this.loading.set(false);
        // Keep nothing stale on screen: an old "all is well" would mislead.
        this.view.set(null);
        this.error.set(e?.status === 403 ? this.i18n.t('bk.adminOnly') : apiError(e, this.i18n, 'bk.loadFailed'));
      },
    });
  }

  /** The "Back up now" button: asks what to include. */
  chooseRun(anchor: HTMLElement): void {
    this.menu.open(anchor, [
      { label: this.i18n.t('bk.nowRecords'), run: () => this.run('RECORDS') },
      { label: this.i18n.t('bk.nowImages'), run: () => this.run('IMAGES') },
      { label: this.i18n.t('bk.nowAll'), run: () => this.run('ALL') },
    ], { below: true });
  }

  run(scope: BackupScope): void {
    this.notice.set(null);
    this.api.run(scope).subscribe({
      next: (view) => {
        this.error.set(null);
        this.view.set(view);
      },
      error: (e) => this.error.set(apiError(e, this.i18n, 'bk.runFailed')),
    });
  }

  openSettings(): void {
    const view = this.view();
    if (!view) {
      this.load();
      return;
    }
    this.notice.set(null);
    this.dialog.open<BackupSettingsResult, BackupView>(BackupSettingsDialogComponent, {
      data: view, hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop',
    }).closed.subscribe((saved) => {
      if (!saved) return;
      this.view.set(saved);
      this.notice.set(this.i18n.t('bk.saved'));
    });
  }

  private when(iso: string | null | undefined): string {
    return dateTime(iso, this.i18n.t, this.i18n.lang());
  }
}
