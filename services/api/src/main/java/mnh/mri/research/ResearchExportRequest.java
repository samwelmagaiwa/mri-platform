package mnh.mri.research;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "research_export_requests")
@Getter
@Setter
@NoArgsConstructor
public class ResearchExportRequest {

  public enum Status { PENDING, APPROVED, REJECTED, EXPORTED }

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @Column(name = "requester_id")
  private UUID requesterId;

  @Column(name = "study_ids", columnDefinition = "UUID[]")
  private UUID[] studyIds;

  @Column(nullable = false, columnDefinition = "TEXT")
  private String purpose;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 20)
  private Status status = Status.PENDING;

  @Column(name = "reviewed_by")
  private UUID reviewedBy;

  @Column(name = "reviewed_at")
  private Instant reviewedAt;

  @Column(name = "export_path", columnDefinition = "TEXT")
  private String exportPath;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();
}
