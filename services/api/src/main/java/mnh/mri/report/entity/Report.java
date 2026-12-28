package mnh.mri.report.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import mnh.mri.auth.entity.User;
import mnh.mri.study.entity.Study;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "reports")
@Getter
@Setter
@NoArgsConstructor
public class Report {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @OneToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "study_id", nullable = false, unique = true, updatable = false)
  private Study study;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "author_id", nullable = false, updatable = false)
  private User author;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 20)
  private ReportStatus status = ReportStatus.DRAFT;

  @Column(nullable = false, columnDefinition = "TEXT")
  private String content = "";

  @Column(columnDefinition = "TEXT")
  private String impression;

  @Column(name = "signed_at")
  private Instant signedAt;

  @Column(name = "pdf_version", nullable = false)
  private int pdfVersion = 0;

  @Column(name = "pdf_generated_at")
  private Instant pdfGeneratedAt;

  // The SR holding this report in the PACS. Written only by ReportRepository.recordSr, so that saving a report never
  // clears or overwrites the record.

  @Column(name = "sr_series_instance_uid", length = 64, updatable = false)
  private String srSeriesInstanceUid;

  @Column(name = "sr_sop_instance_uid", length = 64, updatable = false)
  private String srSopInstanceUid;

  /** How many of the report's addenda that SR holds. */
  @Column(name = "sr_addendum_count", updatable = false)
  private Integer srAddendumCount;

  @Column(name = "sr_stored_at", updatable = false)
  private Instant srStoredAt;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @PreUpdate
  void onUpdate() {
    this.updatedAt = Instant.now();
  }
}
