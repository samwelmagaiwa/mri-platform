package mnh.mri.report.lock;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import mnh.mri.auth.entity.User;

/** Who is editing a study's report, and until when. Written only through {@link ReportLockRepository#claim}. */
@Entity
@Table(name = "report_locks")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class ReportLock {

  @Id
  @Column(name = "study_id")
  private UUID studyId;

  @ManyToOne(fetch = FetchType.LAZY, optional = false)
  @JoinColumn(name = "user_id", nullable = false)
  private User user;

  @Column(name = "expires_at", nullable = false)
  private Instant expiresAt;
}
