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

  @Column(name = "email_on_report_signed", nullable = false)
  private boolean emailOnReportSigned = true;

  @Column(name = "email_on_stat_arrived", nullable = false)
  private boolean emailOnStatArrived = true;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt = Instant.now();

  @PreUpdate
  void onUpdate() { this.updatedAt = Instant.now(); }
}
