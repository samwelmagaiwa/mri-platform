import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';

/** Grafana is served by nginx at /grafana/ on the platform's own address (admins only). */
const DASHBOARD_URL = '/grafana/d/mri-platform-ops?orgId=1&theme=light';

/**
 * System monitoring: the Grafana operations dashboard (PACS, API, ingestion, worklist,
 * critical results, AI queue, disk) shown inside the app. Access is enforced by nginx and the
 * API on every request, not by this page; Grafana signs the administrator in automatically.
 */
@Component({
  selector: 'app-monitoring',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatProgressBarModule, MatToolbarModule, MatTooltipModule],
  template: `
    <div class="table-holder mat-elevation-z4 monitoring">
      <mat-toolbar class="table-header">
        <mat-icon class="header-icon">monitor_heart</mat-icon>
        <h1 class="header-title">System Monitoring</h1>
        <span class="spacer"></span>
        <button mat-icon-button (click)="reload()" matTooltip="Reload dashboard" aria-label="Reload dashboard">
          <mat-icon>refresh</mat-icon>
        </button>
        <a mat-stroked-button class="header-btn" [href]="dashboardUrl" target="_blank" rel="noopener"
           matTooltip="Open Grafana in a new tab">
          <mat-icon>open_in_new</mat-icon>
          <span class="btn-label">Open in new tab</span>
        </a>
      </mat-toolbar>
      @if (loading()) {
        <mat-progress-bar mode="indeterminate" class="loading-bar"></mat-progress-bar>
      }
      <!-- The key forces a fresh iframe on reload. -->
      @for (k of [frameKey()]; track k) {
        <iframe class="frame" [src]="frameSrc" title="Grafana operations dashboard" (load)="loading.set(false)"></iframe>
      }
    </div>
  `,
  styleUrl: './monitoring.component.scss',
})
export class MonitoringComponent {
  private readonly sanitizer = inject(DomSanitizer);

  readonly dashboardUrl = DASHBOARD_URL;
  // Constant, same-origin URL: safe to mark as a trusted resource URL.
  readonly frameSrc = this.sanitizer.bypassSecurityTrustResourceUrl(DASHBOARD_URL);
  readonly loading = signal(true);
  readonly frameKey = signal(0);

  reload(): void {
    this.loading.set(true);
    this.frameKey.update(k => k + 1);
  }
}
