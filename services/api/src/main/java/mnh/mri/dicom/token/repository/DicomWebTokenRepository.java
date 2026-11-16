package mnh.mri.dicom.token.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.dicom.token.entity.DicomWebToken;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface DicomWebTokenRepository extends JpaRepository<DicomWebToken, UUID> {

  Optional<DicomWebToken> findByTokenHash(String tokenHash);

  /** Personal (not launch) tokens that are neither revoked nor expired. */
  @Query("""
      SELECT t FROM DicomWebToken t
      WHERE t.userId = :userId AND t.studyUid IS NULL
        AND t.revokedAt IS NULL AND t.expiresAt > :now
      ORDER BY t.createdAt DESC
      """)
  List<DicomWebToken> findActivePersonal(@Param("userId") UUID userId, @Param("now") Instant now);

  @Modifying
  @Query("UPDATE DicomWebToken t SET t.lastUsedAt = :now WHERE t.id = :id")
  void touch(@Param("id") UUID id, @Param("now") Instant now);

  @Modifying
  @Query("DELETE FROM DicomWebToken t WHERE t.expiresAt < :cutoff")
  int deleteExpiredBefore(@Param("cutoff") Instant cutoff);
}
