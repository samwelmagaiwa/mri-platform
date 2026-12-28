import { Component, DestroyRef, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { AuthService } from '../../core/auth/auth.service';
import { hasAccess } from '../../core/auth/feature-access';
import { BookExamDialogComponent } from './book-exam-dialog.component';
import { CancelExamDialogComponent } from './cancel-exam-dialog.component';
import { ConfirmDialogComponent, ConfirmDialogData } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { ScannerHealth, SseStatus, WorklistEntry, displayName } from './scanner-worklist.models';

/**
 * Examinations booked for the scanners (DICOM Modality Worklist). Scanners read this list,
 * so patient details are never retyped at the console; an entry closes by itself when the
 * matching study arrives.
 */
@Component({
    selector: 'app-scanner-worklist',
    imports: [DatePipe, RouterLink, MatButtonModule, MatIconModule, MatProgressBarModule, MatToolbarModule, MatTooltipModule],
    templateUrl: './scanner-worklist.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './scanner-worklist.component.scss'
})
export class ScannerWorklistComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  readonly day = signal(new Date().toISOString().slice(0, 10));
  readonly entries = signal<WorklistEntry[]>([]);
  readonly loading = signal(false);
  readonly syncing = signal(false);
  readonly scannerHealth = signal<ScannerHealth[]>([]);
  readonly sseStatus = signal<SseStatus>('connecting');
  /** Book, cancel and push to the scanners (API: ScannerWorklistController). */
  readonly canBook = computed(() => hasAccess(this.auth.currentUser()?.roles, 'scanner_booking'));
  readonly counts = computed(() => {
    const list = this.entries();
    return {
      waiting: list.filter(e => e.status === 'SCHEDULED' || e.status === 'PUBLISHED').length,
      done: list.filter(e => e.status === 'COMPLETED').length,
      problems: list.filter(e => e.lastError && (e.status === 'SCHEDULED' || e.status === 'PUBLISHED')).length,
    };
  });
  readonly displayName = displayName;

  private sseSource: EventSource | null = null;
  private sseRetryMs = 2000;
  private sseRetryTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    this.load();
    this.connectSse();
  }

  private connectSse(): void {
    this.sseStatus.set('connecting');
    const es = new EventSource('/api/v1/worklist/events');
    this.sseSource = es;

    es.onopen = () => {
      this.sseStatus.set('connected');
      this.sseRetryMs = 2000; // reset backoff on success
    };

    es.addEventListener('worklist-updated', () => this.load(true));

    es.addEventListener('scanner-health', (event: MessageEvent) => {
      try { this.scannerHealth.set(JSON.parse(event.data)); } catch { /* ignore */ }
    });

    es.onerror = () => {
      es.close();
      this.sseSource = null;
      this.sseStatus.set('disconnected');
      this.sseRetryTimer = setTimeout(() => {
        this.sseRetryMs = Math.min(this.sseRetryMs * 2, 30_000);
        this.connectSse();
      }, this.sseRetryMs);
    };

    this.destroyRef.onDestroy(() => {
      es.close();
      clearTimeout(this.sseRetryTimer);
    });
  }

  load(quiet = false): void {
    if (!quiet) this.loading.set(true);
    this.http.get<WorklistEntry[]>('/api/v1/scanner-worklist', { params: { day: this.day() } }).subscribe({
      next: list => { this.entries.set(list); this.loading.set(false); },
      error: err => {
        this.loading.set(false);
        if (!quiet) this.snackBar.open(err.error?.error ?? 'Could not load the scanner worklist', 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }

  setDay(value: string): void {
    if (!value) return;
    this.day.set(value);
    this.load();
  }

  shiftDay(days: number): void {
    const d = new Date(this.day() + 'T12:00:00');
    d.setDate(d.getDate() + days);
    this.setDay(d.toISOString().slice(0, 10));
  }

  book(): void {
    this.dialog.open(BookExamDialogComponent, { width: '640px', maxWidth: '100vw' })
      .afterClosed().subscribe(created => { if (created) this.load(true); });
  }

  syncNow(): void {
    this.syncing.set(true);
    this.http.post<{ published: number; completed: number; failed: number }>('/api/v1/scanner-worklist/sync', {})
      .subscribe({
        next: r => {
          this.syncing.set(false);
          this.snackBar.open(`Synchronised: ${r.published} published, ${r.completed} completed`
            + (r.failed ? `, ${r.failed} failed` : ''), 'OK', { duration: 4000 });
          this.load(true);
        },
        error: err => {
          this.syncing.set(false);
          this.snackBar.open(err.error?.error ?? 'Synchronisation failed', 'Dismiss', { panelClass: 'snack-error' });
        },
      });
  }

  cancel(e: WorklistEntry): void {
    this.dialog.open(CancelExamDialogComponent, {
      data: { entry: e },
      width: '480px',
      maxWidth: '95vw',
      panelClass: 'cancel-exam-dialog-panel',
    }).afterClosed().subscribe((reason: string | undefined) => {
      if (!reason) return;
      this.http.post<WorklistEntry>(`/api/v1/scanner-worklist/${e.id}/cancel`, { reason }).subscribe({
        next: updated => this.entries.update(list => list.map(x => (x.id === updated.id ? updated : x))),
        error: err => this.snackBar.open(err.error?.error ?? 'Could not cancel', 'Dismiss', { panelClass: 'snack-error' }),
      });
    });
  }

  /** Id of the entry being reinstated (disables its button against double clicks). */
  readonly reinstating = signal<string | null>(null);

  reinstate(e: WorklistEntry): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: {
        title: 'Reinstate exam',
        message: `Book ${displayName(e.patientName)} (${e.patientId}) for "${e.procedureDescription}" again?\n\n`
          + `A new booking with accession ${e.accessionNumber} goes back on the scanners. `
          + 'The cancelled entry is kept as history.',
        confirmLabel: 'Reinstate',
      } satisfies ConfirmDialogData,
      maxWidth: '95vw',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.reinstating.set(e.id);
      this.http.post<WorklistEntry>(`/api/v1/scanner-worklist/${e.id}/reinstate`, {}).subscribe({
        next: () => {
          this.reinstating.set(null);
          this.snackBar.open('Exam reinstated — back on the scanners in a few seconds', 'OK', { duration: 5000 });
          this.load(true);
        },
        error: err => {
          this.reinstating.set(null);
          this.snackBar.open(err.error?.error ?? err.error?.message ?? 'Could not reinstate the exam', 'Dismiss',
            { panelClass: 'snack-error' });
          this.load(true); // e.g. someone else reinstated it meanwhile
        },
      });
    });
  }

  statusLabel(e: WorklistEntry): string {
    switch (e.status) {
      case 'SCHEDULED': return e.lastError ? 'Not on scanners' : 'Being published';
      case 'PUBLISHED': return 'On scanners';
      case 'COMPLETED': return 'Images received';
      case 'CANCELLED': return 'Cancelled';
      case 'EXPIRED': return 'Expired';
    }
  }
}
