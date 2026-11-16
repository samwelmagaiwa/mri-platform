package mnh.mri.aimodel.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** Administrator-controlled on/off switch (and caution label) for one AI function. */
@Entity
@Table(name = "ai_models")
@Getter
@Setter
@NoArgsConstructor
public class AiModel {

  /** Stable id shared with the inference service catalogue, e.g. "lung-nodule-detection". */
  @Id
  @Column(length = 64, nullable = false, updatable = false)
  private String id;

  @Column(nullable = false, length = 120)
  private String name;

  @Column(nullable = false)
  private boolean enabled;

  @Column(nullable = false)
  private boolean experimental;

  @Column(columnDefinition = "text")
  private String caution;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @Column(name = "updated_by")
  private UUID updatedBy;
}
