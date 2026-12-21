package mnh.mri.report.template;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import mnh.mri.auth.entity.User;
import org.hibernate.annotations.UuidGenerator;

/** A reusable standard sentence that a short shortcut expands to while reporting. */
@Entity
@Table(name = "report_phrases")
@Getter
@Setter
@NoArgsConstructor
public class ReportPhrase {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @Column(nullable = false, length = 30)
  private String shortcut;

  @Column(nullable = false, columnDefinition = "TEXT")
  private String text;

  @Column(length = 20)
  private String modality;

  @Column(length = 60)
  private String region;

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
