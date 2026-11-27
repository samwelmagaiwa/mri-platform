/** Mirrors the API's WorklistEntryDto (/api/v1/scanner-worklist). */
export type WorklistStatus = 'SCHEDULED' | 'PUBLISHED' | 'COMPLETED' | 'CANCELLED' | 'EXPIRED';
export type Priority = 'STAT' | 'URGENT' | 'ROUTINE';

export interface WorklistEntry {
  id: string;
  source: 'MANUAL' | 'HIS' | 'FHIR';
  sourceOrderId: string | null;
  accessionNumber: string;
  studyInstanceUid: string;
  patientId: string;
  patientName: string;
  patientBirthDate: string | null;
  patientSex: 'M' | 'F' | 'O' | null;
  modality: string;
  stationAet: string | null;
  scheduledStart: string;
  procedureDescription: string;
  referringPhysician: string | null;
  priority: Priority;
  status: WorklistStatus;
  visibleToScanners: boolean;
  studyId: string | null;
  createdAt: string;
  completedAt: string | null;
  cancelReason: string | null;
  lastError: string | null;
  /** The cancelled entry this one was reinstated from; null for an original booking. */
  reinstatedFromId: string | null;
  /** For a cancelled entry: already reinstated, so it cannot be reinstated again. */
  reinstated: boolean;
}

export const MODALITIES = ['MR', 'CT', 'CR', 'DX', 'US', 'MG', 'XA', 'RF', 'NM', 'PT', 'OT'];

/** "JUMA^ASHA" → "JUMA, ASHA" for display. */
export function displayName(pn: string): string {
  const [family, given] = pn.split('^');
  return given ? `${family}, ${given}` : family;
}

/** Live C-ECHO connectivity status for a registered DICOM scanner node (from API). */
export interface ScannerHealth {
  name: string;
  aet: string;
  host: string;
  port: number;
  /** ONLINE | DEGRADED | OFFLINE | UNKNOWN */
  status: 'ONLINE' | 'DEGRADED' | 'OFFLINE' | 'UNKNOWN';
  latencyMs: number;
  lastCheckedAt: string;
  consecutiveFailures: number;
}

export type SseStatus = 'connected' | 'connecting' | 'disconnected';
