export type AnalysisJobStatus =
  | 'QUEUED'
  | 'RUNNING'
  | 'DONE'
  | 'FAILED_RETRYABLE'
  | 'FAILED';

export type RegionReviewStatus = 'PENDING' | 'ACCEPTED' | 'EDITED' | 'REJECTED';

export interface AnalysisJob {
  id: string;
  studyId: string;
  modelVersionId: string;
  modelName: string;
  modelVersion: string;
  inferenceJobId: string | null;
  status: AnalysisJobStatus;
  attemptCount: number;
  requestedBy: string;
  requestedAt: string;
  completedAt: string | null;
  errorMessage: string | null;
}

export interface SuggestedRegion {
  id: string;
  analysisJobId: string;
  label: string;
  confidence: number;
  geometry: string;
  boundingBox: [number, number, number, number] | null;
  reviewStatus: RegionReviewStatus;
  reviewedBy: string | null;
  reviewedAt: string | null;
  editedGeometry: string | null;
}

export type ModelStatus = 'CANDIDATE' | 'APPROVED' | 'RETIRED';

export interface ModelVersion {
  id: string;
  name: string;
  version: string;
  description: string | null;
  status: ModelStatus;
  createdBy: string;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
}
