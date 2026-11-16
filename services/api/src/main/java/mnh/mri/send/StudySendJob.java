package mnh.mri.send;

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
@Table(name = "study_send_jobs")
@Getter
@Setter
@NoArgsConstructor
public class StudySendJob {

  public enum Status { PENDING, IN_PROGRESS, DONE, FAILED }

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "study_id", nullable = false)
  private Study study;

  @Column(name = "node_name", nullable = false, length = 100)
  private String nodeName;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 20)
  private Status status = Status.PENDING;

  @Column(name = "error_message", columnDefinition = "TEXT")
  private String errorMessage;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "initiated_by")
  private User initiatedBy;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();

  @Column(name = "completed_at")
  private Instant completedAt;
}
