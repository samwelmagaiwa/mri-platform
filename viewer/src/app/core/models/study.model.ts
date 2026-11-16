export type StudyStatus =
  | 'PROCESSING'
  | 'RECEIVED'
  | 'ASSIGNED'
  | 'IN_REVIEW'
  | 'ANALYSIS_PENDING'
  | 'PENDING_REVIEW'
  | 'REPORTED'
  | 'FAILED';

export type StudyPriority = 'STAT' | 'URGENT' | 'ROUTINE';

export interface StudySummary {
  id: string;
  orthancId: string;
  studyInstanceUid: string | null;
  patientId: string | null;
  patientName: string | null;
  studyDate: string | null;
  description: string | null;
  modality: string | null;
  status: StudyStatus;
  priority: StudyPriority;
  seriesCount: number;
  imageCount: number;
  receivedAt: string;
}

export interface ShareLink {
  id: string;
  studyId: string;
  token?: string;
  expiresAt: string;
  revokedAt?: string | null;
}

export interface ReportTemplate {
  id: string;
  name: string;
  modality: string | null;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface FhirOrder {
  id: string;
  fhirRequestId: string;
  accessionNumber: string | null;
  patientId: string | null;
  patientName: string | null;
  modality: string | null;
  priority: string | null;
  requester: string | null;
  clinicalNotes: string | null;
  status: string;
  studyId: string | null;
  matchedAt: string | null;
  receivedAt: string;
}

export interface Department {
  id: string;
  name: string;
  code: string;
}

export interface ResearchExportRequest {
  id: string;
  requesterId: string | null;
  studyIds: string[];
  purpose: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPORTED';
  reviewedBy: string | null;
  reviewedAt: string | null;
  exportPath: string | null;
  createdAt: string;
}

export interface SeriesInfo {
  id: string;
  orthancId: string;
  seriesNumber: number | null;
  description: string | null;
  modality: string | null;
  imageCount: number;
}

export interface StudyDetail extends StudySummary {
  accessionNumber: string | null;
  updatedAt: string;
  series: SeriesInfo[];
}

export interface StudyWorklist {
  content: StudySummary[];
  totalElements: number;
  totalPages: number;
  size: number;
  number: number;
}
