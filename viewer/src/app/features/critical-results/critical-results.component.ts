import { Component, DestroyRef, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { interval } from 'rxjs';
import { CriticalResult, CriticalStatus, dueText } from './critical-results.models';
import { RecordCallDialogComponent } from './record-call-dialog.component';

/** Critical results awaiting acknowledgement (overdue first), with their communication record. */
@Component({
    selector: 'app-critical-results',
    imports: [DatePipe, RouterLink, MatButtonModule, MatButtonToggleModule, MatIconModule, MatProgressBarModule,
        MatToolbarModule, MatTooltipModule],
    templateUrl: './critical-results.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './critical-results.component.scss'
})
export class CriticalResultsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);

  readonly filter = signal<CriticalStatus | 'ALL'>('OPEN');
  readonly results = signal<CriticalResult[]>([]);
  readonly loading = signal(false);
  readonly expanded = signal<string | null>(null);
  readonly details = signal<Partial<Record<string, CriticalResult>>>({});
  readonly now = signal(Date.now());
  readonly dueText = (r: CriticalResult) => dueText(r, this.now());

  ngOnInit(): void {
    this.load();
    interval(30000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.now.set(Date.now());
      this.load(true);
    });
  }

  load(quiet = false): void {
    if (!quiet) this.loading.set(true);
    const f = this.filter();
    const params: Record<string, string> = f === 'ALL' ? {} : { status: f };
    this.http.get<CriticalResult[]>('/api/v1/critical-results', { params }).subscribe({
      next: list => {
        // Overdue first, then by deadline.
        this.results.set([...list].sort((a, b) => Number(b.overdue) - Number(a.overdue)
          || a.ackDueAt.localeCompare(b.ackDueAt)));
        this.loading.set(false);
      },
      error: err => {
        this.loading.set(false);
        if (!quiet) this.snackBar.open(err.error?.error ?? 'Could not load critical results', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  setFilter(f: CriticalStatus | 'ALL'): void {
    this.filter.set(f);
    this.load();
  }

  toggle(r: CriticalResult): void {
    if (this.expanded() === r.id) { this.expanded.set(null); return; }
    this.expanded.set(r.id);
    this.http.get<CriticalResult>(`/api/v1/critical-results/${r.id}`).subscribe({
      next: d => this.details.update(m => ({ ...m, [r.id]: d })),
    });
  }

  recordCall(r: CriticalResult): void {
    this.dialog.open(RecordCallDialogComponent, { data: r, maxWidth: '100vw' }).afterClosed().subscribe(updated => {
      if (updated) {
        this.snackBar.open('Loop closed — communication recorded', 'OK', { duration: 4000 });
        this.load(true);
      }
    });
  }

  cancel(r: CriticalResult): void {
    const reason = window.prompt('Cancel this critical result (flagged in error)?\nReason (at least 10 characters, kept in the record):');
    if (reason === null) return;
    if (reason.trim().length < 10) {
      this.snackBar.open('Give a reason of at least 10 characters', 'Dismiss', { panelClass: 'snack-error' });
      return;
    }
    this.http.post(`/api/v1/critical-results/${r.id}/cancel`, { reason: reason.trim() }).subscribe({
      next: () => this.load(true),
      error: err => this.snackBar.open(err.error?.error ?? 'Could not cancel', 'Dismiss', { panelClass: 'snack-error' }),
    });
  }

  eventIcon(type: string): string {
    return ({ FLAGGED: 'flag', NOTIFIED: 'mark_email_read', NOT_NOTIFIED: 'mail_lock', ESCALATED: 'campaign',
      ACKNOWLEDGED: 'done_all', CANCELLED: 'block' } as Record<string, string>)[type] ?? 'circle';
  }
}
