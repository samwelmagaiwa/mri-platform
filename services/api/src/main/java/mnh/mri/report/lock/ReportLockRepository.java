package mnh.mri.report.lock;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ReportLockRepository extends JpaRepository<ReportLock, UUID> {

  /**
   * Takes or renews the lease in one statement, so two callers can never both get it. The row stays locked until
   * the surrounding transaction ends, which also makes writes to the same report wait for each other.
   *
   * @return 1 when {@code userId} now holds the lease, 0 (nothing changed) while somebody else does
   */
  @Modifying(flushAutomatically = true)
  @Query(value = """
      INSERT INTO report_locks AS held (study_id, user_id, expires_at)
      VALUES (:studyId, :userId, :expiresAt)
      ON CONFLICT (study_id) DO UPDATE
         SET user_id = EXCLUDED.user_id, expires_at = EXCLUDED.expires_at
       WHERE held.user_id = EXCLUDED.user_id OR held.expires_at <= :now
      """, nativeQuery = true)
  int claim(@Param("studyId") UUID studyId, @Param("userId") UUID userId,
      @Param("now") Instant now, @Param("expiresAt") Instant expiresAt);

  @Query("SELECT l FROM ReportLock l JOIN FETCH l.user WHERE l.studyId = :studyId AND l.expiresAt > :now")
  Optional<ReportLock> findActive(@Param("studyId") UUID studyId, @Param("now") Instant now);

  @Modifying
  @Query("DELETE FROM ReportLock l WHERE l.studyId = :studyId AND l.user.id = :userId")
  void release(@Param("studyId") UUID studyId, @Param("userId") UUID userId);
}
