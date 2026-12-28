import { Component, inject, signal, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Router, RouterLink } from '@angular/router';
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
import { hasAccess } from '../../core/auth/feature-access';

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
    imports: [
        CommonModule, RouterLink, MatCardModule, MatIconModule, MatButtonModule,
        MatProgressSpinnerModule, MatTableModule, MatChipsModule,
        MatTooltipModule, MatDividerModule, MatSnackBarModule,
    ],
    template: `
<div class="pr-wrap">
  <div class="pr-banner">
    <div class="pr-banner-inner">
      <div class="pr-icon-wrap"><mat-icon>rate_review</mat-icon></div>
      <div>
        <h1 class="pr-title">Peer Reviews</h1>
        <p class="pr-subtitle">Review radiologist reports and flag discrepancies</p>
      </div>
    </div>
  </div>
  <div class="pr-body">
  @if (loading()) {
    <div class="center-spinner"><mat-spinner diameter="40"></mat-spinner></div>
  } @else if (reviews().length === 0) {
    <div class="empty-state">
      <mat-icon>check_circle_outline</mat-icon>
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
          <span [class]="'pr-status pr-status--' + r.status.toLowerCase()">{{ r.status }}</span>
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
</div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .pr-wrap { display: flex; flex-direction: column; min-height: 100%; }
    .pr-banner {
      background: linear-gradient(135deg, #2b307d 0%, #3949ab 100%);
      color: #fff; padding: 20px 28px; flex-shrink: 0;
    }
    .pr-banner-inner { display: flex; align-items: center; gap: 16px; max-width: 1100px; }
    .pr-icon-wrap {
      display: grid; place-items: center; width: 48px; height: 48px;
      border-radius: 50%; background: rgba(255,255,255,.18); flex-shrink: 0;
    }
    .pr-icon-wrap mat-icon { font-size: 24px; width: 24px; height: 24px; }
    .pr-title { margin: 0; font-size: 1.35rem; font-weight: 600; }
    .pr-subtitle { margin: 3px 0 0; font-size: .78rem; opacity: .82; }
    .pr-body { padding: 24px; max-width: 1100px; }
    .center-spinner { display: flex; justify-content: center; padding: 48px; }
    .pr-table { width: 100%; }
    .empty-state {
      display: flex; flex-direction: column; align-items: center; gap: 10px;
      padding: 64px 24px; color: #78849e;
    }
    .empty-state mat-icon { font-size: 48px; width: 48px; height: 48px; opacity: .4; }
    .study-link { color: #3f51b5; text-decoration: none; font-weight: 500; }
    .study-link:hover { text-decoration: underline; }
    .ml-8 { margin-left: 8px; }
    .pr-status {
      display: inline-block; padding: 2px 10px; border-radius: 12px;
      font-size: .72rem; font-weight: 600; letter-spacing: .05em; text-transform: uppercase;
    }
    .pr-status--pending   { background: #fff3e0; color: #e65100; }
    .pr-status--agreed    { background: #e8f5e9; color: #2e7d32; }
    .pr-status--disagreed { background: #fce4ec; color: #c62828; }
  `]
})
export class PeerReviewComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly snack = inject(MatSnackBar);

  readonly cols = ['study', 'requestedBy', 'assignedTo', 'requestedAt', 'status', 'actions'];
  readonly reviews = signal<PeerReview[]>([]);
  readonly loading = signal(true);

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    // Those who oversee peer review see every pending one; other radiologists see their own.
    const oversees = hasAccess(this.auth.currentUser()?.roles, 'peer_review_oversight');
    const url = oversees ? '/api/v1/peer-reviews/pending' : '/api/v1/peer-reviews/my';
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
