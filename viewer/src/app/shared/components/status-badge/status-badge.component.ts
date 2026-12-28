import { Component, input, computed, ChangeDetectionStrategy } from '@angular/core';

import { StudyStatus } from '../../../core/models/study.model';

interface StatusMeta {
  label:   string;
  color:   string;
  bg:      string;
  pulsing?: boolean;
}

const STATUS_CONFIG: Record<StudyStatus, StatusMeta> = {
  PROCESSING:       { label: 'Retrieving…',   color: '#ff9800', bg: 'rgba(255,152,0,.12)',  pulsing: true },
  RECEIVED:         { label: 'Received',       color: '#42a5f5', bg: 'rgba(66,165,245,.12)' },
  ASSIGNED:         { label: 'Assigned',       color: '#ffa726', bg: 'rgba(255,167,38,.12)' },
  IN_PROGRESS:      { label: 'Scanning…',     color: '#ff6f00', bg: 'rgba(255,111,0,.12)',  pulsing: true },
  IN_REVIEW:        { label: 'In Review',      color: '#5c6bc0', bg: 'rgba(92,107,192,.12)' },
  ANALYSIS_PENDING: { label: 'AI Pending',     color: '#ab47bc', bg: 'rgba(171,71,188,.12)' },
  PENDING_REVIEW:   { label: 'Pending Review', color: '#26a69a', bg: 'rgba(38,166,154,.12)' },
  REPORTED:         { label: 'Reported',       color: '#66bb6a', bg: 'rgba(102,187,106,.12)' },
  FAILED:           { label: 'Failed',         color: '#ef5350', bg: 'rgba(239,83,80,.12)' },
};

@Component({
    selector: 'app-status-badge',
    imports: [],
    template: `
    <span class="status-badge"
          [style.color]="meta().color"
          [style.background]="meta().bg"
          [class.pulsing]="meta().pulsing">
      <span class="dot" [style.background]="meta().color"></span>
      {{ meta().label }}
    </span>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .status-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 2px 10px;
      border-radius: 20px;
      font-size: .72rem;
      font-weight: 600;
      white-space: nowrap;
      letter-spacing: .3px;
    }

    .dot {
      width: 6px; height: 6px;
      border-radius: 50%;
      flex-shrink: 0;
    }

    .pulsing .dot {
      animation: pulse-dot 1.2s infinite ease-in-out;
    }

    @keyframes pulse-dot {
      0%,100% { transform: scale(.9); opacity: .7; }
      50% { transform: scale(1.4); opacity: 1; }
    }
  `]
})
export class StatusBadgeComponent {
  readonly status = input.required<StudyStatus>();
  readonly meta = computed<StatusMeta>(() =>
    STATUS_CONFIG[this.status()] ?? { label: this.status(), color: '#9e9e9e', bg: 'rgba(158,158,158,.1)' }
  );
}
