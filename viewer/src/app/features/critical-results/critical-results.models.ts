/** Mirrors the API's critical-result DTOs. */
export type CriticalSeverity = 'CRITICAL' | 'URGENT' | 'UNEXPECTED';
export type CriticalStatus = 'OPEN' | 'ACKNOWLEDGED' | 'CANCELLED';

export interface CriticalEvent {
  type: string;
  detail: string | null;
  actorUserId: string | null;
  actorName: string | null;
  at: string;
}

export interface CriticalResult {
  id: string;
  studyId: string;
  accessionNumber: string | null;
  patientId: string | null;
  patientName: string | null;
  severity: CriticalSeverity;
  finding: string;
  recipientName: string;
  recipientEmail: string | null;
  recipientPhone: string | null;
  status: CriticalStatus;
  flaggedBy: string;
  flaggedAt: string;
  ackDueAt: string;
  overdue: boolean;
  acknowledgedAt: string | null;
  acknowledgedByName: string | null;
  acknowledgedMethod: 'LINK' | 'VERBAL' | null;
  escalationLevel: number;
  cancelReason: string | null;
  events: CriticalEvent[];
}

export interface FlagResult {
  result: CriticalResult;
  notified: boolean;
  notificationDetail: string;
}

export const SEVERITIES: { value: CriticalSeverity; label: string; hint: string }[] = [
  { value: 'CRITICAL', label: 'Critical', hint: 'Immediately life-threatening — acknowledge within 1 hour' },
  { value: 'URGENT', label: 'Urgent', hint: 'Needs action within hours — acknowledge within 6 hours' },
  { value: 'UNEXPECTED', label: 'Significant unexpected', hint: 'e.g. suspicious mass — acknowledge within 3 days' },
];

/** "in 23 min" / "12 min overdue". */
export function dueText(r: CriticalResult, now = Date.now()): string {
  const mins = Math.round((new Date(r.ackDueAt).getTime() - now) / 60000);
  const fmt = (m: number) => (Math.abs(m) >= 120 ? `${Math.round(Math.abs(m) / 60)} h` : `${Math.abs(m)} min`);
  return mins >= 0 ? `due in ${fmt(mins)}` : `${fmt(mins)} overdue`;
}
