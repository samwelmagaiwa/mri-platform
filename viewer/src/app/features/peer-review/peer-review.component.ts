import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { MatChipsModule } from '@angular/material/chips';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatDividerModule } from '@angular/material/divider';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { AuthService } from '../../core/auth/auth.service';

interface PeerReview {
  id: string;
  reportId: string;
  studyId: string;
  requestedByUsername: string;
  assignedToUsername: string | null;
  status: 'PENDING' | 'AGREED' | 'DISAGREED';
  notes: string | null;
  requestedAt: string;
  completedAt: string | null;
}

@Component({
  selector: 'app-peer-review',
  standalone: true,
  imports: [
    CommonModule, MatCardModule, MatIconModule, MatButtonModule,
    MatProgressSpinnerModule, MatTableModule, MatChipsModule,
    MatTooltipModule, MatDividerModule, MatSnackBarModule,
  ],
  template: `
<div class="pr-wrap">
  <div class="pr-header">
    <mat-icon>rate_review</mat-icon>
    <h1>Peer Reviews</h1>
  </div>

  @if (loading()) {
    <mat-spinner diameter="40"></mat-spinner>
  } @else if (reviews().length === 0) {
    <div class="empty-state">
      <mat-icon>check_circle</mat-icon>
      <p>No pending peer reviews.</p>
    </div>
  } @else {
    <table mat-table [dataSource]="reviews()" class="pr-table mat-elevation-z2">
      <ng-container matColumnDef="study">
        <th mat-header-cell *matHeaderCellDef>Study</th>
        <td mat-cell *matCellDef="let r">
          <a [routerLink]="['/report', r.studyId]" class="study-link">View Report</a>
        </td>
      </ng-container>

      <ng-container matColumnDef="requestedBy">
        <th mat-header-cell *matHeaderCellDef>Requested By</th>
        <td mat-cell *matCellDef="let r">{{ r.requestedByUsername }}</td>
      </ng-container>

      <ng-container matColumnDef="assignedTo">
        <th mat-header-cell *matHeaderCellDef>Assigned To</th>
        <td mat-cell *matCellDef="let r">{{ r.assignedToUsername ?? '—' }}</td>
      </ng-container>

      <ng-container matColumnDef="requestedAt">
        <th mat-header-cell *matHeaderCellDef>Requested</th>
        <td mat-cell *matCellDef="let r">{{ r.requestedAt | date:'mediumDate' }}</td>
      </ng-container>

      <ng-container matColumnDef="status">
        <th mat-header-cell *matHeaderCellDef>Status</th>
        <td mat-cell *matCellDef="let r">
          <mat-chip [color]="chipColor(r.status)" highlighted>{{ r.status }}</mat-chip>
        </td>
      </ng-container>

      <ng-container matColumnDef="actions">
        <th mat-header-cell *matHeaderCellDef></th>
        <td mat-cell *matCellDef="let r">
          @if (r.status === 'PENDING' && canComplete(r)) {
            <button mat-stroked-button color="primary" (click)="complete(r, 'AGREED')"
                    matTooltip="Agree with original report">Agree</button>
            <button mat-stroked-button color="warn" (click)="complete(r, 'DISAGREED')"
                    class="ml-8" matTooltip="Flag discrepancy for discussion">Disagree</button>
          }
        </td>
      </ng-container>

      <tr mat-header-row *matHeaderRowDef="cols"></tr>
      <tr mat-row *matRowDef="let row; columns: cols;"></tr>
    </table>
  }
</div>
  `,
  styles: [`
    .pr-wrap { padding: 24px; max-width: 1100px; margin: 0 auto; }
    .pr-header { display: flex; align-items: center; gap: 12px; margin-bottom: 24px; }
    .pr-header h1 { margin: 0; font-size: 1.5rem; }
    .pr-table { width: 100%; }
    .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px;
                   padding: 48px; color: var(--mat-sys-on-surface-variant); }
    .study-link { color: inherit; text-decoration: underline; cursor: pointer; }
    .ml-8 { margin-left: 8px; }
  `],
})
export class PeerReviewComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);

  readonly cols = ['study', 'requestedBy', 'assignedTo', 'requestedAt', 'status', 'actions'];
  readonly reviews = signal<PeerReview[]>([]);
  readonly loading = signal(true);

  private readonly isAdmin = this.auth.isAdmin;

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    const url = this.isAdmin() ? '/api/v1/peer-reviews/pending' : '/api/v1/peer-reviews/my';
    this.http.get<PeerReview[]>(url).subscribe({
      next: data => { this.reviews.set(data); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  canComplete(r: PeerReview): boolean {
    const username = this.auth.currentUser()?.username;
    return r.assignedToUsername == null || r.assignedToUsername === username;
  }

  chipColor(status: string): 'primary' | 'warn' | 'accent' {
    if (status === 'AGREED') return 'primary';
    if (status === 'DISAGREED') return 'warn';
    return 'accent';
  }

  complete(r: PeerReview, outcome: 'AGREED' | 'DISAGREED'): void {
    this.http.patch<PeerReview>(`/api/v1/peer-reviews/${r.id}/complete`, { outcome }).subscribe({
      next: updated => {
        this.reviews.update(list => list.map(pr => pr.id === updated.id ? updated : pr));
        this.snack.open(`Review marked as ${outcome}.`, 'OK', { duration: 3000 });
      },
      error: () => this.snack.open('Failed to submit review.', 'Dismiss', { duration: 4000 }),
    });
  }
}
