import { Component, input, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { StudyStatus } from '../../../core/models/study.model';

interface StatusMeta {
  label: string;
  type: 'info' | 'warning' | 'primary' | 'success' | 'danger' | 'basic';
  pulsing?: boolean;
}

const STATUS_CONFIG: Record<StudyStatus, StatusMeta> = {
  PROCESSING:       { label: 'Retrieving Data…', type: 'warning', pulsing: true },
  RECEIVED:         { label: 'Received',         type: 'info' },
  ASSIGNED:         { label: 'Assigned',         type: 'warning' },
  IN_REVIEW:        { label: 'In Review',        type: 'primary' },
  ANALYSIS_PENDING: { label: 'AI Pending',       type: 'warning' },
  PENDING_REVIEW:   { label: 'Pending Review',   type: 'info' },
  REPORTED:         { label: 'Reported',         type: 'success' },
  FAILED:           { label: 'Failed',           type: 'danger' },
};

@Component({
  selector: 'app-status-badge',
  standalone: true,
  imports: [CommonModule],
  template: `
    <span class="mri-badge mri-badge--{{ meta().type }}" [class.mri-badge--pulsing]="meta().pulsing">
      <span class="badge-dot"></span>
      {{ meta().label }}
    </span>
  `,
  styles: [`
    .mri-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 20px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.5px;
      text-transform: uppercase;
      white-space: nowrap;
      transition: all 0.2s ease;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15);
    }

    .badge-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
    }

    .mri-badge--pulsing .badge-dot {
      animation: pulse-dot 1.2s infinite ease-in-out;
    }

    @keyframes pulse-dot {
      0%, 100% {
        transform: scale(0.9);
        opacity: 0.7;
      }
      50% {
        transform: scale(1.4);
        opacity: 1;
        box-shadow: 0 0 10px #ffaa00;
      }
    }

    .mri-badge--info {
      background: rgba(51, 102, 255, 0.18);
      color: #7099ff;
      border: 1px solid rgba(51, 102, 255, 0.4);
      .badge-dot { background: #3366ff; box-shadow: 0 0 6px #3366ff; }
    }

    .mri-badge--warning {
      background: rgba(255, 170, 0, 0.18);
      color: #ffc94d;
      border: 1px solid rgba(255, 170, 0, 0.4);
      .badge-dot { background: #ffaa00; box-shadow: 0 0 6px #ffaa00; }
    }

    .mri-badge--primary {
      background: rgba(161, 110, 255, 0.2);
      color: #c4a1ff;
      border: 1px solid rgba(161, 110, 255, 0.45);
      .badge-dot { background: #a16eff; box-shadow: 0 0 6px #a16eff; }
    }

    .mri-badge--success {
      background: rgba(0, 214, 143, 0.18);
      color: #00d68f;
      border: 1px solid rgba(0, 214, 143, 0.4);
      .badge-dot { background: #00d68f; box-shadow: 0 0 6px #00d68f; }
    }

    .mri-badge--danger {
      background: rgba(255, 61, 113, 0.18);
      color: #ff3d71;
      border: 1px solid rgba(255, 61, 113, 0.4);
      .badge-dot { background: #ff3d71; box-shadow: 0 0 6px #ff3d71; }
    }

    .mri-badge--basic {
      background: rgba(143, 155, 179, 0.18);
      color: #8f9bb3;
      border: 1px solid rgba(143, 155, 179, 0.3);
      .badge-dot { background: #8f9bb3; }
    }
  `],
})
export class StatusBadgeComponent {
  readonly status = input.required<StudyStatus>();

  readonly meta = computed<StatusMeta>(() => {
    return STATUS_CONFIG[this.status()] ?? { label: this.status(), type: 'basic' };
  });
}
