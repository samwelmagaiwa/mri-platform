package mnh.mri.analysis.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import mnh.mri.model.entity.ModelVersion;
import mnh.mri.study.entity.Study;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "analysis_jobs")
@Getter
@Setter
@NoArgsConstructor
public class AnalysisJob {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "study_id", nullable = false)
  private Study study;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "model_version_id", nullable = false)
  private ModelVersion modelVersion;

  @Column(name = "inference_job_id", length = 64)
  private String inferenceJobId;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 20)
  private AnalysisJobStatus status = AnalysisJobStatus.QUEUED;

  @Column(name = "attempt_count", nullable = false)
  private short attemptCount = 0;

  @Column(name = "requested_by", nullable = false)
  private UUID requestedBy;

  @Column(name = "requested_at", nullable = false, updatable = false)
  private Instant requestedAt = Instant.now();

  @Column(name = "completed_at")
  private Instant completedAt;

  @Column(name = "error_message", columnDefinition = "text")
  private String errorMessage;

  /** Comma-separated AI model ids this analysis runs; null for jobs created before V12. */
  @Column(name = "requested_models", columnDefinition = "text")
  private String requestedModels;

  /** True when the radiologist accepted the AI result (set via PATCH …/accept). */
  @Column(name = "accepted")
  private Boolean accepted;

  /** Earliest time the scheduler may resubmit this job (T3-05 exponential back-off). Null = immediately retryable. */
  @Column(name = "next_retry_at")
  private java.time.Instant nextRetryAt;

  public java.util.List<String> getRequestedModelList() {
    if (requestedModels == null || requestedModels.isBlank()) {
      return java.util.List.of();
    }
    return java.util.Arrays.stream(requestedModels.split(",")).map(String::trim)
        .filter(s -> !s.isEmpty()).toList();
  }

  public void setRequestedModelList(java.util.List<String> ids) {
    this.requestedModels = ids == null || ids.isEmpty() ? null : String.join(",", ids);
  }
}
