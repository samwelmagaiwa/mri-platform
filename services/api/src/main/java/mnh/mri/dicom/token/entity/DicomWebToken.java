package mnh.mri.dicom.token.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * A long-lived bearer token accepted only by the DICOMweb proxy (desktop viewers
 * such as 3D Slicer). The raw token is never stored, only its SHA-256 hash.
 */
@Entity
@Table(name = "dicomweb_tokens")
@Getter
@Setter
@NoArgsConstructor
public class DicomWebToken {

  @Id
  @Column(nullable = false, updatable = false)
  private UUID id = UUID.randomUUID();

  @Column(name = "user_id", nullable = false, updatable = false)
  private UUID userId;

  @Column(nullable = false, length = 60)
  private String name;

  @Column(name = "token_hash", nullable = false, unique = true, length = 64, updatable = false)
  private String tokenHash;

  @Column(name = "token_hint", nullable = false, length = 8, updatable = false)
  private String tokenHint;

  /** Set for one-study launch tokens; {@code null} for personal tokens. */
  @Column(name = "study_uid", length = 128, updatable = false)
  private String studyUid;

  /** Comma-separated SeriesInstanceUIDs a launch token is limited to; {@code null} = whole study. */
  @Column(name = "series_uids", columnDefinition = "TEXT", updatable = false)
  private String seriesUids;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt = Instant.now();

  @Column(name = "expires_at", nullable = false)
  private Instant expiresAt;

  @Column(name = "last_used_at")
  private Instant lastUsedAt;

  @Column(name = "revoked_at")
  private Instant revokedAt;

  public boolean isLaunchToken() {
    return studyUid != null;
  }

  public boolean isUsable(Instant now) {
    return revokedAt == null && now.isBefore(expiresAt);
  }
}
