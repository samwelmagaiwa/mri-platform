import { Component, Input, OnChanges, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Router } from '@angular/router';
import { StudySummary } from '../../core/models/study.model';
import { StudyService } from '../../core/services/study.service';
import { StatusBadgeComponent } from '../../shared/components/status-badge/status-badge.component';

@Component({
  selector: 'app-prior-studies-panel',
  standalone: true,
  imports: [
    CommonModule,
    MatButtonModule, MatCardModule, MatDividerModule,
    MatIconModule, MatProgressSpinnerModule, MatTooltipModule,
    StatusBadgeComponent,
  ],
  template: `
    <div class="prior-panel">
      <div class="prior-header">
        <mat-icon>history</mat-icon>
        <span>Prior Studies</span>
        @if (loading()) { <mat-spinner diameter="16"></mat-spinner> }
      </div>
      @if (priors().length === 0 && !loading()) {
        <p class="prior-empty">No prior studies found for this patient.</p>
      }
      @for (s of priors(); track s.id) {
        <div class="prior-row" [class.prior-row--current]="s.id === currentStudyId"
             (click)="open(s)" matTooltip="{{ s.description || s.modality }}">
          <div class="prior-row__meta">
            <span class="prior-row__date">{{ formatDate(s.studyDate) }}</span>
            @if (s.modality) { <span class="modality-chip">{{ s.modality }}</span> }
          </div>
          <div class="prior-row__desc">{{ s.description || '—' }}</div>
          <app-status-badge [status]="s.status"></app-status-badge>
        </div>
        <mat-divider></mat-divider>
      }
    </div>
  `,
  styles: [`
    .prior-panel { font-size: .85rem; }
    .prior-header {
      display: flex; align-items: center; gap: 8px;
      font-weight: 600; color: #5c6bc0; padding: 8px 0 10px;
      mat-spinner { margin-left: auto; }
    }
    .prior-empty { color: #90a4ae; padding: 8px 0; }
    .prior-row {
      padding: 8px 4px; cursor: pointer; border-radius: 4px;
      &:hover { background: #f5f5f5; }
    }
    .prior-row--current { background: #e8eaf6; }
    .prior-row__meta { display: flex; align-items: center; gap: 8px; margin-bottom: 2px; }
    .prior-row__date { color: #546e7a; font-size: .78rem; }
    .prior-row__desc { color: #263238; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 220px; }
    .modality-chip {
      background: #e8eaf6; color: #3f51b5; padding: 1px 7px;
      border-radius: 10px; font-size: .72rem; font-weight: 600;
    }
  `],
})
export class PriorStudiesPanelComponent implements OnChanges {
  @Input() patientId!: string;
  @Input() currentStudyId?: string;

  private readonly studySvc = inject(StudyService);
  private readonly router = inject(Router);

  readonly priors = signal<StudySummary[]>([]);
  readonly loading = signal(false);

  ngOnChanges(): void {
    if (this.patientId) { this.load(); }
  }

  load(): void {
    this.loading.set(true);
    this.studySvc.getWorklist({ patientId: this.patientId, size: 20 }).subscribe({
      next: (page) => {
        this.priors.set(page.content.filter(s => s.id !== this.currentStudyId));
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  open(s: StudySummary): void {
    this.router.navigate(['/studies', s.id]);
  }

  formatDate(d?: string): string {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  }
}
