// ── External HIS worklist (Jeeva API) ────────────────────────────────────────
export type HisOrderStatus = 'P' | 'A' | 'R' | 'V' | 'C';
export type HisOrderStatusLabel = 'PENDING' | 'ACCEPTED' | 'REPORTED' | 'VERIFIED' | 'CANCELLED' | 'SAVED';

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
  orderStatus: HisOrderStatus | '';  // empty on a saved row
  orderStatusLabel: HisOrderStatusLabel;
  sequenceNumber: number;      // 1 = do first (lowest = highest priority)
  testCode: string;
  serviceCode: string;
  department: string;
  /** From the copy the server kept earlier, for a day the HIS cannot return. Its HIS status is unknown. */
  saved?: boolean;
}

export interface HisWorklistPage {
  content: HisWorklistItem[];
  total: number;
  hisAvailable: boolean;
  /** Days of a date range the HIS did not answer for. Absent from a server that cannot list a range. */
  failedDays?: string[];
}

/** A report as the HIS holds it. */
export interface HisReport {
  findings: string | null;
  impression: string | null;
  reportedBy: string | null;
  reportedAt: string | null;   // ISO date-time
  verifiedBy: string | null;
  verifiedAt: string | null;
  verified: boolean;           // false: preliminary, not signed off
}

export interface HisReportAnswer {
  state: 'AVAILABLE' | 'NOT_CONNECTED' | 'NOT_FOUND' | 'NOT_VERIFIED' | 'UNREACHABLE';
  report: HisReport | null;    // present only when AVAILABLE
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

/** A C-STORE job sending a study to a DICOM destination. */
export interface StudySendJob {
  id: string;
  nodeName: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'DONE' | 'FAILED';
  createdAt: string;
  completedAt: string | null;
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

export type TemplateSectionKind = 'CLINICAL' | 'TECHNIQUE' | 'COMPARISON' | 'FINDINGS' | 'IMPRESSION' | 'OTHER';

/** One section of a structured report template. */
export interface TemplateSection {
  key: string;
  title: string;
  kind: TemplateSectionKind;
  text: string;
}

export interface ReportTemplate {
  id: string;
  name: string;
  modality: string | null;
  /** Flat text of the whole template; always present (legacy clients use only this). */
  body: string;
  /** Structured form; null/absent for a legacy flat template. */
  sections?: TemplateSection[] | null;
  systemDefault?: boolean;
  createdAt: string;
  updatedAt: string;
}

/** A reusable standard sentence; typing `.shortcut` + Tab in the report expands it. */
export interface ReportPhrase {
  id: string;
  shortcut: string;
  text: string;
  modality: string | null;
  region: string | null;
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
