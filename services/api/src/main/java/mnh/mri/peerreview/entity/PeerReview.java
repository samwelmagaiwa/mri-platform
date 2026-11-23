package mnh.mri.peerreview.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import mnh.mri.auth.entity.User;
import mnh.mri.report.entity.Report;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "peer_reviews")
@Getter
@Setter
@NoArgsConstructor
public class PeerReview {

  @Id
  @UuidGenerator
  @Column(updatable = false, nullable = false)
  private UUID id;

  @OneToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "report_id", nullable = false, unique = true, updatable = false)
  private Report report;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "requested_by", nullable = false, updatable = false)
  private User requestedBy;

  @ManyToOne(fetch = FetchType.LAZY)
  @JoinColumn(name = "assigned_to")
  private User assignedTo;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 20)
  private PeerReviewStatus status = PeerReviewStatus.PENDING;

  @Column(columnDefinition = "TEXT")
  private String notes;

  @Column(name = "requested_at", nullable = false, updatable = false)
  private Instant requestedAt = Instant.now();

  @Column(name = "completed_at")
  private Instant completedAt;
}
