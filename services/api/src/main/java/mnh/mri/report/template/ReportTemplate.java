package mnh.mri.report.template;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import mnh.mri.auth.entity.User;
import org.hibernate.annotations.UuidGenerator;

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
