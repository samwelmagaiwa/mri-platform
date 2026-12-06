import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';

const DASHBOARD_BASE = '/grafana/d/mri-platform-ops?orgId=1&theme=light&kiosk=1';

interface TimeRange { label: string; from: string; to: string; }

const TIME_RANGES: TimeRange[] = [
  { label: 'Last 1 hour',   from: 'now-1h',  to: 'now' },
  { label: 'Last 6 hours',  from: 'now-6h',  to: 'now' },
  { label: 'Last 24 hours', from: 'now-24h', to: 'now' },
  { label: 'Last 7 days',   from: 'now-7d',  to: 'now' },
  { label: 'Last 30 days',  from: 'now-30d', to: 'now' },
];

const REFRESH_INTERVALS = [
  { label: 'Off', value: '' },
  { label: '10s', value: '10s' },
  { label: '30s', value: '30s' },
  { label: '1m',  value: '1m'  },
  { label: '5m',  value: '5m'  },
];

/**
 * System monitoring: the Grafana operations dashboard (PACS, API, ingestion, worklist,
 * critical results, AI queue, disk) shown inside the app. Access is enforced by nginx and the
 * API on every request, not by this page; Grafana signs the administrator in automatically.
 *
 * kiosk=1 hides Grafana's own toolbar; time range and refresh are controlled here instead.
 */
@Component({
  selector: 'app-monitoring',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatSelectModule, MatToolbarModule, MatTooltipModule],
  template: `
    <div class="table-holder mat-elevation-z4 monitoring">
      <mat-toolbar class="table-header">
        <mat-icon class="header-icon">monitor_heart</mat-icon>
        <h1 class="header-title">System Monitoring</h1>
        <span class="spacer"></span>

        <mat-select class="toolbar-select" [value]="timeRange()" (valueChange)="timeRange.set($event)"
                    matTooltip="Time range" aria-label="Time range">
          @for (r of timeRanges; track r.from) {
            <mat-option [value]="r">{{ r.label }}</mat-option>
          }
        </mat-select>

        <mat-select class="toolbar-select refresh-select" [value]="refreshInterval()"
                    (valueChange)="refreshInterval.set($event)"
                    matTooltip="Auto-refresh interval" aria-label="Auto-refresh interval">
          @for (r of refreshIntervals; track r.value) {
            <mat-option [value]="r">
              <mat-icon class="refresh-icon">autorenew</mat-icon> {{ r.label }}
            </mat-option>
          }
        </mat-select>

        <button mat-icon-button (click)="reload()" matTooltip="Reload dashboard" aria-label="Reload dashboard">
          <mat-icon>refresh</mat-icon>
        </button>
        <a mat-stroked-button class="header-btn" [href]="openUrl()" target="_blank" rel="noopener"
           matTooltip="Open Grafana in a new tab">
          <mat-icon>open_in_new</mat-icon>
          <span class="btn-label">Open in new tab</span>
        </a>
      </mat-toolbar>
      @if (loading()) {
        <mat-progress-bar mode="indeterminate" class="loading-bar"></mat-progress-bar>
      }
      <!-- The key forces a fresh iframe on reload or time-range change. -->
      @for (k of [frameKey()]; track k) {
        <iframe class="frame" [src]="frameSrc()" title="Grafana operations dashboard"
                (load)="loading.set(false)"></iframe>
      }
    </div>
  `,
  styleUrl: './monitoring.component.scss',
})
export class MonitoringComponent {
  private readonly sanitizer = inject(DomSanitizer);

  readonly timeRanges      = TIME_RANGES;
  readonly refreshIntervals = REFRESH_INTERVALS;

  readonly timeRange      = signal<TimeRange>(TIME_RANGES[2]);   // Last 24 hours
  readonly refreshInterval = signal(REFRESH_INTERVALS[2]);       // 30s
  readonly loading         = signal(true);
  readonly frameKey        = signal(0);

  readonly openUrl = computed(() => {
    const r = this.timeRange();
    const ref = this.refreshInterval();
    return `${DASHBOARD_BASE}&from=${r.from}&to=${r.to}${ref.value ? '&refresh=' + ref.value : ''}`;
  });

  readonly frameSrc = computed(() =>
    this.sanitizer.bypassSecurityTrustResourceUrl(this.openUrl())
  );

  reload(): void {
    this.loading.set(true);
    this.frameKey.update(k => k + 1);
  }
}
