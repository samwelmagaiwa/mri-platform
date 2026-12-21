package mnh.mri.report.template;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import mnh.mri.auth.entity.User;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.annotations.UuidGenerator;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "report_templates")
@Getter
@Setter
@NoArgsConstructor
public class ReportTemplate {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @Column(nullable = false, length = 120)
  private String name;

  @Column(length = 20)
  private String modality;

  @Column(nullable = false, columnDefinition = "TEXT")
  private String body;

  /** Structured form (ordered sections); null for a legacy flat template. {@code body} is derived from it. */
  @JdbcTypeCode(SqlTypes.JSON)
  @Column(columnDefinition = "jsonb")
  private List<TemplateSection> sections;

  /** Shipped with the platform: can be edited by an administrator but not deleted. */
  @Column(name = "system_default", nullable = false)
  private boolean systemDefault;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "created_by")
  private User createdBy;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @PreUpdate
  void onUpdate() { this.updatedAt = Instant.now(); }
}
