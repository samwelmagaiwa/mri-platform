package mnh.mri.critical.entity;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** One step in the communication record of a critical result. */
@Entity
@Table(name = "critical_result_events")
@Getter
@Setter
@NoArgsConstructor
public class CriticalResultEvent {

  @Id
  @GeneratedValue(strategy = GenerationType.UUID)
  private UUID id;

  @Column(name = "critical_result_id", nullable = false)
  private UUID criticalResultId;

  /** FLAGGED, NOTIFIED, NOT_NOTIFIED, ESCALATED, ACKNOWLEDGED, CANCELLED. */
  @Column(name = "event_type", nullable = false, length = 20)
  private String eventType;

  @Column(columnDefinition = "text")
  private String detail;

  @Column(name = "actor_user_id")
  private UUID actorUserId;

  @Column(name = "actor_name")
  private String actorName;

  @Column(name = "occurred_at", nullable = false)
  private Instant occurredAt = Instant.now();

  public static CriticalResultEvent of(UUID resultId, String type, String detail, UUID userId, String name) {
    CriticalResultEvent e = new CriticalResultEvent();
    e.setCriticalResultId(resultId);
    e.setEventType(type);
    e.setDetail(detail);
    e.setActorUserId(userId);
    e.setActorName(name);
    return e;
  }
}
