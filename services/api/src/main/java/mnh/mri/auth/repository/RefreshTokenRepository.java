package mnh.mri.auth.repository;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.auth.entity.RefreshToken;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface RefreshTokenRepository extends JpaRepository<RefreshToken, UUID> {

  Optional<RefreshToken> findByTokenHash(String tokenHash);

  @Modifying
  @Query("DELETE FROM RefreshToken t WHERE t.userId = :userId")
  void deleteAllByUserId(UUID userId);

  @Modifying
  @Query("DELETE FROM RefreshToken t WHERE t.expiresAt < :now")
  void deleteExpiredBefore(Instant now);
}
