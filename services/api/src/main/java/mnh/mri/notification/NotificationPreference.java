package mnh.mri.notification;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

@Entity
@Table(name = "notification_preferences")
@Getter
@Setter
@NoArgsConstructor
public class NotificationPreference {

  @Id
  @Column(name = "user_id", nullable = false)
  private UUID userId;

  // The table still has email_on_report_signed (V14, defaults to true): unused since that e-mail was removed, and
  // kept so that a rollback to the previous release still finds it.
  @Column(name = "email_on_stat_arrived", nullable = false)
  private boolean emailOnStatArrived = true;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @PreUpdate
  void onUpdate() { this.updatedAt = Instant.now(); }
}
