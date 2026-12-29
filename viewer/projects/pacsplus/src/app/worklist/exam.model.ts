import type { StudyStatus, StudySummary } from '@mri/core/models/study.model';
import type { TranslationKey } from '../core/i18n/en';
import { formatDicomDate, formatDicomTime, formatPersonName } from '../core/dicom-json';

/** Where a row's study is, when it is another DICOM server that was searched rather than the platform's list. */
export interface RemoteOrigin {
  server: string;
  uid: string;
  sex: string;
  birthDate: string;
  accession: string;
  /** The platform's identifier once it holds the study too. */
  studyId: string | null;
}

export type ExamRow = StudySummary & { remote?: RemoteOrigin };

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

/** Dictionary key of each report state's display text (the state itself stays English: it is a CSS hook, not text). */
export const REPORT_STATE_KEY: Readonly<Record<ReportState, TranslationKey>> = {
  Unread: 'wl.stateUnread', Reading: 'wl.stateReading', Confirmed: 'wl.stateConfirmed', Failed: 'wl.stateFailed',
};

/** Server-side status filter for each choice of the Report filter. */
export const REPORT_FILTERS: ReadonlyArray<{ state: ReportState; statuses: string }> = [
  { state: 'Unread', statuses: 'PROCESSING,RECEIVED,ASSIGNED' },
  { state: 'Reading', statuses: 'IN_PROGRESS,IN_REVIEW,ANALYSIS_PENDING,PENDING_REVIEW' },
  { state: 'Confirmed', statuses: 'REPORTED' },
  { state: 'Failed', statuses: 'FAILED' },
];

export const MODALITIES = ['CR', 'CT', 'DX', 'MG', 'MR', 'NM', 'OT', 'PT', 'RF', 'US', 'XA'];

export const SORT_FIELDS: ReadonlyArray<{ label: TranslationKey; field: string }> = [
  { label: 'wl.colStudyDate', field: 'receivedAt' },
  { label: 'wl.colPatientId', field: 'patientId' },
  { label: 'wl.colPatientName', field: 'patientName' },
  { label: 'wl.colModality', field: 'modality' },
  { label: 'wl.colStudyDesc', field: 'description' },
  { label: 'wl.colReport', field: 'status' },
  { label: 'wl.colPriority', field: 'priority' },
  { label: 'wl.colSeries', field: 'seriesCount' },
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
