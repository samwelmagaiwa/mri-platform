import { Component, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { StudyStatus } from '../../../core/models/study.model';

const STATUS_LABELS: Record<StudyStatus, string> = {
  RECEIVED: 'Received',
  ASSIGNED: 'Assigned',
  IN_REVIEW: 'In Review',
  ANALYSIS_PENDING: 'AI Pending',
  PENDING_REVIEW: 'Pending Review',
  REPORTED: 'Reported',
  FAILED: 'Failed',
};

@Component({
  selector: 'app-status-badge',
  standalone: true,
  imports: [CommonModule],
  template: `
    <span class="badge" [class]="'badge--' + status().toLowerCase().replace('_', '-')">
      {{ label() }}
    </span>
  `,
  styles: [`
    .badge {
      display: inline-flex;
      align-items: center;
      padding: 2px 10px;
      border-radius: 12px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.4px;
      text-transform: uppercase;
      white-space: nowrap;
    }
    .badge--received        { background: #dbeafe; color: #1d4ed8; }
    .badge--assigned        { background: #fef3c7; color: #92400e; }
    .badge--in-review       { background: #ede9fe; color: #5b21b6; }
    .badge--analysis-pending{ background: #ffedd5; color: #9a3412; }
    .badge--pending-review  { background: #e0e7ff; color: #3730a3; }
    .badge--reported        { background: #dcfce7; color: #15803d; }
    .badge--failed          { background: #fee2e2; color: #b91c1c; }
  `],
})
export class StatusBadgeComponent {
  readonly status = input.required<StudyStatus>();
  readonly label = () => STATUS_LABELS[this.status()] ?? this.status();
}
