import type { StudyStatus, StudySummary } from '@mri/core/models/study.model';
import { formatDicomDate, formatDicomTime, formatPersonName } from '../core/dicom-json';

export type ExamRow = StudySummary;

/** The reference client's "Report" column, derived from the platform's study workflow status. */
export type ReportState = 'Unread' | 'Reading' | 'Confirmed' | 'Failed';

export function reportState(status: StudyStatus): ReportState {
  switch (status) {
    case 'REPORTED': return 'Confirmed';
    case 'FAILED': return 'Failed';
    case 'IN_PROGRESS': case 'IN_REVIEW': case 'ANALYSIS_PENDING': case 'PENDING_REVIEW': return 'Reading';
    default: return 'Unread';
  }
}

/** Server-side status filter for each choice of the Report filter. */
export const REPORT_FILTERS: ReadonlyArray<{ label: string; statuses: string }> = [
  { label: 'Unread', statuses: 'PROCESSING,RECEIVED,ASSIGNED' },
  { label: 'Reading', statuses: 'IN_PROGRESS,IN_REVIEW,ANALYSIS_PENDING,PENDING_REVIEW' },
  { label: 'Confirmed', statuses: 'REPORTED' },
  { label: 'Failed', statuses: 'FAILED' },
];

export const MODALITIES = ['CR', 'CT', 'DX', 'MG', 'MR', 'NM', 'OT', 'PT', 'RF', 'US', 'XA'];

export const SORT_FIELDS: ReadonlyArray<{ label: string; field: string }> = [
  { label: 'Study Date', field: 'receivedAt' },
  { label: 'Patient ID', field: 'patientId' },
  { label: 'Patient Name', field: 'patientName' },
  { label: 'Modality', field: 'modality' },
  { label: 'Study Desc', field: 'description' },
  { label: 'Report', field: 'status' },
  { label: 'Priority', field: 'priority' },
  { label: '#Series', field: 'seriesCount' },
];

export function displayName(row: ExamRow): string {
  return formatPersonName(row.patientName);
}

/** "2026/12/18 23:33:40" in the workstation's local time, as in the reference client. */
export function displayDateTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function displayStudyHeader(row: ExamRow): string {
  return `${row.patientId ?? ''} ${displayName(row)} ${displayDateTime(row.receivedAt)} ${row.description ?? ''}`.trim();
}

export { formatDicomDate, formatDicomTime };
