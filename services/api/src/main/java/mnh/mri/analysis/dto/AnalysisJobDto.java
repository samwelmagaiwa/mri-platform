package mnh.mri.analysis.dto;

import java.time.Instant;
import java.util.UUID;
import mnh.mri.analysis.entity.AnalysisJob;

public record AnalysisJobDto(
    UUID id,
    UUID studyId,
    UUID modelVersionId,
    String modelName,
    String modelVersion,
    String inferenceJobId,
    String status,
    int attemptCount,
    UUID requestedBy,
    Instant requestedAt,
    Instant completedAt,
    String errorMessage
) {
  public static AnalysisJobDto from(AnalysisJob job) {
    return new AnalysisJobDto(
        job.getId(),
        job.getStudy().getId(),
        job.getModelVersion().getId(),
        job.getModelVersion().getName(),
        job.getModelVersion().getVersion(),
        job.getInferenceJobId(),
        job.getStatus().name(),
        job.getAttemptCount(),
        job.getRequestedBy(),
        job.getRequestedAt(),
        job.getCompletedAt(),
        job.getErrorMessage());
  }
}
