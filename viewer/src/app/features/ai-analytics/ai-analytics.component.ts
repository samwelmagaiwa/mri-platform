import { Component, OnInit, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonModule } from '@angular/material/button';
import { MatTooltipModule } from '@angular/material/tooltip';
import { environment } from '../../../environments/environment';

interface JobStat {
  model: string;
  total: number;
  accepted: number;
  avgTurnaroundMs: number;
}

interface AiAnalytics {
  overallTotal: number;
  overallAccepted: number;
  avgTurnaroundMs: number;
  byModel: JobStat[];
}

@Component({
  selector: 'app-ai-analytics',
  standalone: true,
  imports: [
    CommonModule,
    MatCardModule, MatIconModule, MatProgressBarModule,
    MatToolbarModule, MatButtonModule, MatTooltipModule,
  ],
  templateUrl: './ai-analytics.component.html',
  styleUrl: './ai-analytics.component.scss',
})
export class AiAnalyticsComponent implements OnInit {
  private readonly http = inject(HttpClient);

  readonly analytics = signal<AiAnalytics | null>(null);
  readonly loading = signal(false);

  readonly acceptanceRate = computed(() => {
    const a = this.analytics();
    if (!a || a.overallTotal === 0) return 0;
    return Math.round((a.overallAccepted / a.overallTotal) * 100);
  });

  readonly avgTurnaroundSec = computed(() => {
    const a = this.analytics();
    return a ? (a.avgTurnaroundMs / 1000).toFixed(1) : '—';
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.http.get<AiAnalytics>(`${environment.apiBaseUrl}/api/v1/analysis-jobs/analytics`).subscribe({
      next: (d) => { this.analytics.set(d); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  modelAcceptance(stat: JobStat): number {
    return stat.total === 0 ? 0 : Math.round((stat.accepted / stat.total) * 100);
  }
}
