package mnh.mri.study.repository;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyPriority;
import mnh.mri.study.entity.StudyStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface StudyRepository
    extends JpaRepository<Study, UUID>, JpaSpecificationExecutor<Study> {

  Optional<Study> findByOrthancId(String orthancId);

  boolean existsByOrthancId(String orthancId);

  /**
   * Records that the study's STAT e-mail is being sent. Returns 1 to the first caller and 0 ever after, also between
   * concurrent transactions: the second update waits for the first one's row lock. A rollback releases the claim.
   */
  @Modifying(flushAutomatically = true)
  @Query("update Study s set s.statNotifiedAt = :at where s.id = :id and s.statNotifiedAt is null")
  int claimStatNotification(@Param("id") UUID id, @Param("at") Instant at);

  Optional<Study> findByAccessionNumber(String accessionNumber);

  Optional<Study> findFirstByStudyInstanceUid(String studyInstanceUid);

  /** Live (not soft-deleted) study with this StudyInstanceUID — used to close worklist entries. */
  Optional<Study> findFirstByStudyInstanceUidAndDeletedAtIsNull(String studyInstanceUid);

  /** Which of these StudyInstanceUIDs we hold, and under which identifier: one query for a whole search result. */
  List<StudyRef> findByStudyInstanceUidInAndDeletedAtIsNull(Collection<String> studyInstanceUids);

  /** Just enough of a study to point at it and say where its report stands. */
  interface StudyRef {
    UUID getId();

    String getStudyInstanceUid();

    StudyStatus getStatus();

    StudyPriority getPriority();
  }

  /** Live study with this accession number (fallback match for worklist entries). */
  Optional<Study> findFirstByAccessionNumberAndDeletedAtIsNull(String accessionNumber);

  /** All registered Orthanc study IDs — used to diff against Orthanc during reconciliation. */
  @Query("select s.orthancId from Study s")
  Set<String> findAllOrthancIds();

  /** Counts of today's pending studies (not REPORTED/CANCELLED) grouped by modality code. */
  @Query(value = """
      SELECT s.modality, COUNT(*) AS cnt
      FROM studies s
      WHERE s.deleted_at IS NULL
        AND s.status NOT IN ('REPORTED', 'CANCELLED')
        AND s.received_at >= CURRENT_DATE
        AND s.received_at <  CURRENT_DATE + INTERVAL '1 day'
      GROUP BY s.modality
      """, nativeQuery = true)
  List<Object[]> countPendingByModality();

  long countByStatusAndDeletedAtIsNull(StudyStatus status);

  long countByPriorityInAndStatusNotInAndDeletedAtIsNull(
      Collection<StudyPriority> priorities, Collection<StudyStatus> excludedStatuses);
}
