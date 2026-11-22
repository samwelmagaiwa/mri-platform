package mnh.mri.burn;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * Every state change is a conditional UPDATE on the current status, so the database
 * enforces the state machine even if two threads race (worker vs. cancel vs. restart).
 * Each method returns the number of rows changed: 0 means the guard did not match.
 */
@Repository
public interface BurnJobRepository extends JpaRepository<BurnJob, UUID> {

  List<BurnJob> findByStatusIn(Collection<BurnStatus> statuses);

  long countByStatusIn(Collection<BurnStatus> statuses);

  long countByStatusAndFinishedAtAfter(BurnStatus status, Instant since);

  Optional<BurnJob> findFirstByStudyIdAndStatusInOrderByCreatedAtDesc(UUID studyId, Collection<BurnStatus> statuses);

  @Transactional
  @Modifying(clearAutomatically = true)
  @Query("update BurnJob j set j.status = :to, j.progress = :progress where j.id = :id and j.status = :from")
  int transition(@Param("id") UUID id, @Param("from") BurnStatus from, @Param("to") BurnStatus to,
      @Param("progress") int progress);

  /** Progress only moves forward and only within the stage the caller believes is current. */
  @Transactional
  @Modifying(clearAutomatically = true)
  @Query("update BurnJob j set j.progress = :progress "
      + "where j.id = :id and j.status = :status and j.progress < :progress")
  int advanceProgress(@Param("id") UUID id, @Param("status") BurnStatus status, @Param("progress") int progress);

  @Transactional
  @Modifying(clearAutomatically = true)
  @Query("update BurnJob j set j.volumeId = :volumeId, j.discBytes = :discBytes, j.fileCount = :fileCount, "
      + "j.reportIncluded = :reportIncluded where j.id = :id")
  int recordDiscContents(@Param("id") UUID id, @Param("volumeId") String volumeId,
      @Param("discBytes") long discBytes, @Param("fileCount") int fileCount,
      @Param("reportIncluded") boolean reportIncluded);

  /** Sets or clears (null) what the operator must do, e.g. insert a blank disc. */
  @Transactional
  @Modifying(clearAutomatically = true)
  @Query("update BurnJob j set j.operatorPrompt = :prompt where j.id = :id")
  int updatePrompt(@Param("id") UUID id, @Param("prompt") String prompt);

  /** Verified disc: VERIFYING → DONE at 100 %. */
  @Transactional
  @Modifying(clearAutomatically = true)
  @Query("update BurnJob j set j.status = mnh.mri.burn.BurnStatus.DONE, j.progress = 100, j.finishedAt = :now "
      + "where j.id = :id and j.status = mnh.mri.burn.BurnStatus.VERIFYING")
  int complete(@Param("id") UUID id, @Param("now") Instant now);

  /** Ends an active job as FAILED or CANCELLED; progress stays where it stopped. */
  @Transactional
  @Modifying(clearAutomatically = true)
  @Query("update BurnJob j set j.status = :to, j.errorMessage = :error, j.finishedAt = :now, "
      + "j.operatorPrompt = null where j.id = :id and j.status = :from")
  int abort(@Param("id") UUID id, @Param("from") BurnStatus from, @Param("to") BurnStatus to,
      @Param("error") String error, @Param("now") Instant now);

  @Transactional
  @Modifying(clearAutomatically = true)
  @Query("update BurnJob j set j.cancelRequested = true where j.id = :id and j.status in :active")
  int requestCancel(@Param("id") UUID id, @Param("active") Collection<BurnStatus> active);
}
