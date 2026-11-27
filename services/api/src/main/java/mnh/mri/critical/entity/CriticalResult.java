package mnh.mri.critical.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** A finding that must reach the referring clinician, with the closed-loop state. */
@Entity
@Table(name = "critical_results")
@Getter
@Setter
@NoArgsConstructor
public class CriticalResult {

  @Id
  @GeneratedValue(strategy = GenerationType.UUID)
  private UUID id;

  @Column(name = "study_id", nullable = false)
  private UUID studyId;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 12)
  private CriticalSeverity severity;

  @Column(nullable = false, columnDefinition = "text")
  private String finding;

  @Column(name = "recipient_name", nullable = false)
  private String recipientName;

  @Column(name = "recipient_email")
  private String recipientEmail;

  @Column(name = "recipient_phone", length = 40)
  private String recipientPhone;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 12)
  private CriticalStatus status = CriticalStatus.OPEN;

  @Column(name = "flagged_by", nullable = false)
  private UUID flaggedBy;

  @Column(name = "flagged_at", nullable = false)
  private Instant flaggedAt = Instant.now();

  @Column(name = "ack_due_at", nullable = false)
  private Instant ackDueAt;

  /** SHA-256 (hex) of the acknowledgement link token; the token itself is never stored. */
  @JdbcTypeCode(SqlTypes.CHAR)
  @Column(name = "ack_token_hash", length = 64)
  private String ackTokenHash;

  @Column(name = "ack_token_expires_at")
  private Instant ackTokenExpiresAt;

  @Column(name = "acknowledged_at")
  private Instant acknowledgedAt;

  @Column(name = "acknowledged_by_name")
  private String acknowledgedByName;

  /** LINK or VERBAL. */
  @Column(name = "acknowledged_method", length = 10)
  private String acknowledgedMethod;

  @Column(name = "escalation_level", nullable = false)
  private short escalationLevel;

  @Column(name = "next_escalation_at")
  private Instant nextEscalationAt;

  @Column(name = "cancel_reason", columnDefinition = "text")
  private String cancelReason;

  public boolean isOverdue(Instant now) {
    return status == CriticalStatus.OPEN && ackDueAt.isBefore(now);
  }
}
