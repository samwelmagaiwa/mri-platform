import { Component, DestroyRef, OnInit, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { interval } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTableModule } from '@angular/material/table';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { StudyService } from '../../core/services/study.service';
import { StudySummary } from '../../core/models/study.model';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

/** Milliseconds in one hour. */
const HOUR_MS = 3_600_000;

/** SLA window: studies should be assigned within 2 hours of receipt. */
const SLA_WARN_MS  = HOUR_MS;        // 1 h: amber
const SLA_BREACH_MS = 2 * HOUR_MS;   // 2 h: red

@Component({
    selector: 'app-intake',
    imports: [
        RouterLink, DatePipe,
        MatButtonModule, MatIconModule, MatProgressBarModule,
        MatTableModule, MatToolbarModule, MatTooltipModule,
        StatusBadgeComponent,
    ],
    templateUrl: './intake.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './intake.component.scss'
})
export class IntakeComponent implements OnInit {
  private readonly studyService = inject(StudyService);
  private readonly destroyRef   = inject(DestroyRef);

  readonly studies  = signal<StudySummary[]>([]);
  readonly loading  = signal(false);
  readonly lastLoad = signal<Date | null>(null);

  readonly columns = ['sla', 'patientName', 'patientId', 'modality', 'receivedAt', 'priority', 'actions'];

  /** Counts for the header chips. */
  readonly counts = computed(() => {
    const list = this.studies();
    const now = Date.now();
    return {
      total:   list.length,
      ok:      list.filter(s => now - new Date(s.receivedAt).getTime() < SLA_WARN_MS).length,
      warn:    list.filter(s => { const a = now - new Date(s.receivedAt).getTime(); return a >= SLA_WARN_MS && a < SLA_BREACH_MS; }).length,
      breach:  list.filter(s => now - new Date(s.receivedAt).getTime() >= SLA_BREACH_MS).length,
    };
  });

  ngOnInit(): void {
    this.load();
    // Auto-refresh every 30 s — keeps SLA colours current without a full page reload.
    interval(30_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.load());
  }

  load(): void {
    this.loading.set(true);
    const fromDate = new Date(Date.now() - 24 * HOUR_MS).toISOString().slice(0, 10);
    this.studyService.getWorklist({ status: 'RECEIVED', fromDate, size: 200, sort: 'receivedAt,asc' })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: page => {
          this.studies.set(page.content ?? []);
          this.lastLoad.set(new Date());
          this.loading.set(false);
        },
        error: () => this.loading.set(false),
      });
  }

  slaClass(study: StudySummary): 'ok' | 'warn' | 'breach' {
    const age = Date.now() - new Date(study.receivedAt).getTime();
    if (age >= SLA_BREACH_MS) return 'breach';
    if (age >= SLA_WARN_MS)   return 'warn';
    return 'ok';
  }

  slaLabel(study: StudySummary): string {
    const ms = Date.now() - new Date(study.receivedAt).getTime();
    const h  = Math.floor(ms / HOUR_MS);
    const m  = Math.floor((ms % HOUR_MS) / 60_000);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }
}
