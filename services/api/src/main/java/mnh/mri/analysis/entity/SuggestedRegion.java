package mnh.mri.analysis.entity;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.UuidGenerator;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "suggested_regions")
@Getter
@Setter
@NoArgsConstructor
public class SuggestedRegion {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "analysis_job_id", nullable = false)
  private AnalysisJob job;

  @Column(nullable = false, length = 100)
  private String label;

  @Column(nullable = false, precision = 5, scale = 4)
  private BigDecimal confidence;

  /** JSON text; the JSON type code makes Hibernate bind it as jsonb (a plain varchar is rejected). */
  @JdbcTypeCode(SqlTypes.JSON)
  @Column(nullable = false, columnDefinition = "jsonb")
  private String geometry;

  @Enumerated(EnumType.STRING)
  @Column(name = "review_status", nullable = false, length = 20)
  private RegionReviewStatus reviewStatus = RegionReviewStatus.PENDING;

  @Column(name = "reviewed_by")
  private UUID reviewedBy;

  @Column(name = "reviewed_at")
  private Instant reviewedAt;

  @JdbcTypeCode(SqlTypes.JSON)
  @Column(name = "edited_geometry", columnDefinition = "jsonb")
  private String editedGeometry;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();
}
