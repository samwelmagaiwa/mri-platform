package mnh.mri.research;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

/**
 * A request for a de-identified research dataset. Approval by an administrator
 * starts {@link ResearchExportWorker}, which writes one ZIP to the export volume.
 */
@Entity
@Table(name = "research_export_requests")
@Getter
@Setter
@NoArgsConstructor
public class ResearchExportRequest {

  /** PENDING → APPROVED → EXPORTING → EXPORTED, or REJECTED; FAILED may be retried. */
  public enum Status { PENDING, APPROVED, REJECTED, EXPORTING, EXPORTED, FAILED }

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @Column(name = "requester_id")
  private UUID requesterId;

  @Column(nullable = false, length = 160)
  private String title;

  @Column(name = "study_ids", columnDefinition = "UUID[]")
  private UUID[] studyIds;

  @Column(nullable = false, columnDefinition = "TEXT")
  private String purpose;

  /** Free-text inclusion criteria, for the reviewer (the study list is authoritative). */
  @Column(columnDefinition = "TEXT")
  private String criteria;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 20)
  private Status status = Status.PENDING;

  @Column(name = "reviewed_by")
  private UUID reviewedBy;

  @Column(name = "reviewed_at")
  private Instant reviewedAt;

  @Column(name = "review_comment", columnDefinition = "TEXT")
  private String reviewComment;

  /** Server-side path of the ZIP; never sent to clients. */
  @Column(name = "export_path", columnDefinition = "TEXT")
  private String exportPath;

  @Column(name = "error_message", columnDefinition = "TEXT")
  private String errorMessage;

  @Column(name = "exported_at")
  private Instant exportedAt;

  @Column(name = "instance_count")
  private Integer instanceCount;

  @Column(name = "file_size_bytes")
  private Long fileSizeBytes;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();
}
