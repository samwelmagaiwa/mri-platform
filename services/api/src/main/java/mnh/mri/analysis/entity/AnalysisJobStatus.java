package mnh.mri.analysis.entity;

public enum AnalysisJobStatus {
  QUEUED,
  RUNNING,
  DONE,
  FAILED_RETRYABLE,
  FAILED
}
