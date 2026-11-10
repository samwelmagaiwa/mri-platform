package mnh.mri.assignment.entity;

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
@Table(name = "assignments")
@Getter
@Setter
@NoArgsConstructor
public class Assignment {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "study_id", nullable = false, updatable = false)
  private Study study;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "assigned_to", nullable = false, updatable = false)
  private User assignedTo;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "assigned_by", nullable = false, updatable = false)
  private User assignedBy;

  @Column(name = "assigned_at", nullable = false, updatable = false)
  private Instant assignedAt = Instant.now();

  @Column(name = "due_at")
  private Instant dueAt;

  @Column(name = "is_active", nullable = false)
  private boolean active = true;

  @Column(length = 500)
  private String notes;
}
