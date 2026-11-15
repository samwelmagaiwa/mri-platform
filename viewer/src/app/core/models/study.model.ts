export type StudyStatus =
  | 'PROCESSING'
  | 'RECEIVED'
  | 'ASSIGNED'
  | 'IN_REVIEW'
  | 'ANALYSIS_PENDING'
  | 'PENDING_REVIEW'
  | 'REPORTED'
  | 'FAILED';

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
  seriesCount: number;
  imageCount: number;
  receivedAt: string;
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
