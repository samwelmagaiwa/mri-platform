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
}
