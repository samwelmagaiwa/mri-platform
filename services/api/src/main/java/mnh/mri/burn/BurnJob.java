package mnh.mri.burn;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

/**
 * One patient disc burn. Created QUEUED; after that the worker changes it only through
 * the guarded update queries in {@link BurnJobRepository}, so a cancel request and the
 * worker's progress updates never overwrite each other.
 */
@Entity
@Table(name = "burn_jobs")
@Getter
@Setter
@NoArgsConstructor
public class BurnJob {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @Column(name = "study_id", nullable = false, updatable = false)
  private UUID studyId;

  @Column(nullable = false, length = 64, updatable = false)
  private String drive;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 8, updatable = false)
  private DiscMedia media;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 20)
  private BurnStatus status = BurnStatus.QUEUED;

  @Column(nullable = false)
  private int progress;

  @Column(nullable = false, updatable = false)
  private boolean simulated;

  @Column(name = "volume_id", length = 32)
  private String volumeId;

  @Column(name = "disc_bytes")
  private Long discBytes;

  @Column(name = "file_count")
  private Integer fileCount;

  /** The signed report was written to the disc as REPORT.PDF. */
  @Column(name = "report_included", nullable = false)
  private boolean reportIncluded;

  /** The operator confirmed burning without a signed report (images only). */
  @Column(name = "without_report_confirmed", nullable = false, updatable = false)
  private boolean withoutReportConfirmed;

  /** What the operator must do while WAITING_FOR_DISC, e.g. "Insert a blank DVD — 1.3 GB needed". */
  @Column(name = "operator_prompt", columnDefinition = "TEXT")
  private String operatorPrompt;

  @Column(name = "cancel_requested", nullable = false)
  private boolean cancelRequested;

  @Column(name = "error_message", columnDefinition = "TEXT")
  private String errorMessage;

  @Column(name = "requested_by", nullable = false, updatable = false)
  private UUID requestedBy;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();

  @Column(name = "finished_at")
  private Instant finishedAt;
}
