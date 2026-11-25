// ── External HIS worklist (Jeeva API) ────────────────────────────────────────
export type HisOrderStatus = 'P' | 'A' | 'R' | 'V' | 'C';
export type HisOrderStatusLabel = 'PENDING' | 'ACCEPTED' | 'REPORTED' | 'VERIFIED' | 'CANCELLED';

export interface HisWorklistItem {
  orderNumber: string;
  medicalRecordNumber: string;
  registrationNumber: string;  // hospital admission/reg no. (blank for outpatients)
  patientName: string;
  ageDisplay: string;
  sex: string;
  orderDate: string | null;    // ISO date yyyy-MM-dd
  orderTime: string | null;    // HH:mm:ss
  orderType: string;           // R=Radiology, L=Laboratory
  serviceName: string;
  modality: string;            // DICOM code: MR, CT, US, CR, MG, RF, XA, NM, PT, OT
  orderStatus: HisOrderStatus;
  orderStatusLabel: HisOrderStatusLabel;
  sequenceNumber: number;      // 1 = do first (lowest = highest priority)
  testCode: string;
  serviceCode: string;
  department: string;
}

export interface HisWorklistPage {
  content: HisWorklistItem[];
  total: number;
  hisAvailable: boolean;
}

export type StudyStatus =
  | 'PROCESSING'
  | 'RECEIVED'
  | 'ASSIGNED'
  | 'IN_PROGRESS'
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

export interface ModalityCount {
  group: string;
  label: string;
  icon: string;
  dicomCodes: string[] | null;
  count: number;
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
  matchedStudyId: string | null;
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
  requesterName: string | null;
  title: string;
  purpose: string;
  criteria: string | null;
  studyCount: number;
  status: ResearchExportStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewComment: string | null;
  errorMessage: string | null;
  exportedAt: string | null;
  instanceCount: number | null;
  fileSizeBytes: number | null;
  createdAt: string;
}

export type ResearchExportStatus =
  'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPORTING' | 'EXPORTED' | 'FAILED';

/** One-time download link (60 s) returned by the API for large files. */
export interface DownloadTicket {
  url: string;
  expiresAt: string;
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
