import { Component, OnInit, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';

import { HttpClient } from '@angular/common/http';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';

interface JobStat {
  model: string;
  total: number;
  /** Jobs whose suggested regions have all been accepted, edited or rejected. */
  reviewed: number;
  /** Reviewed jobs with no rejected region. */
  accepted: number;
  avgTurnaroundMs: number;
}

interface AiAnalytics {
  overallTotal: number;
  overallReviewed: number;
  overallAccepted: number;
  avgTurnaroundMs: number;
  byModel: JobStat[];
}

/** Null while nothing has been reviewed: there is no rate to show then, which is not the same as 0%. */
function acceptancePercent(accepted: number, reviewed: number): number | null {
  return reviewed === 0 ? null : Math.round((accepted / reviewed) * 100);
}

@Component({
    selector: 'app-ai-analytics',
    imports: [
    MatCardModule,
    MatIconModule,
    MatProgressBarModule,
    MatToolbarModule,
    MatButtonModule,
    MatTooltipModule
],
    templateUrl: './ai-analytics.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './ai-analytics.component.scss'
})
export class AiAnalyticsComponent implements OnInit {
  private readonly http = inject(HttpClient);

  readonly analytics = signal<AiAnalytics | null>(null);
  readonly loading = signal(false);

  readonly acceptanceRate = computed(() => {
    const a = this.analytics();
    return a ? acceptancePercent(a.overallAccepted, a.overallReviewed) : null;
  });

  readonly avgTurnaroundSec = computed(() => {
    const a = this.analytics();
    return a ? (a.avgTurnaroundMs / 1000).toFixed(1) : '—';
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.http.get<AiAnalytics>('/api/v1/analysis-jobs/analytics').subscribe({
      next: (d) => { this.analytics.set(d); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  modelAcceptance(stat: JobStat): number | null {
    return acceptancePercent(stat.accepted, stat.reviewed);
  }
}
