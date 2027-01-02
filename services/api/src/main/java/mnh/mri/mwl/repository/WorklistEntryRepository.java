package mnh.mri.mwl.repository;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistSource;
import mnh.mri.mwl.entity.WorklistStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

@Repository
public interface WorklistEntryRepository extends JpaRepository<WorklistEntry, UUID> {

  List<WorklistEntry> findByStatusIn(Collection<WorklistStatus> statuses);

  /** Closed entries still published on Orthanc (to be withdrawn). */
  List<WorklistEntry> findByStatusInAndOrthancWorklistIdIsNotNull(Collection<WorklistStatus> statuses);

  List<WorklistEntry> findByScheduledStartBetweenOrderByScheduledStartAsc(Instant from, Instant to);

  boolean existsBySourceAndSourceOrderId(WorklistSource source, String sourceOrderId);

  boolean existsByAccessionNumber(String accessionNumber);

  java.util.Optional<WorklistEntry> findByStudyInstanceUidAndStatusIn(
      String studyInstanceUid, Collection<WorklistStatus> statuses);

  java.util.Optional<WorklistEntry> findFirstByAccessionNumberAndStatusIn(
      String accessionNumber, Collection<WorklistStatus> statuses);

  /** Live (open or completed) entries holding this accession — a reinstatement must not clash. */
  boolean existsByAccessionNumberAndStatusNotIn(String accessionNumber, Collection<WorklistStatus> statuses);

  boolean existsBySourceAndSourceOrderIdAndStatusNotIn(
      WorklistSource source, String sourceOrderId, Collection<WorklistStatus> statuses);

  java.util.Optional<WorklistEntry> findByReinstatedFromId(UUID reinstatedFromId);

  /** Of the given entries, those that have already been reinstated. */
  @Query("SELECT e.reinstatedFromId FROM WorklistEntry e WHERE e.reinstatedFromId IN :ids")
  List<UUID> findReinstatedIds(@org.springframework.data.repository.query.Param("ids") Collection<UUID> ids);

  long countByStatus(WorklistStatus status);

  /** Open entries whose last publish/withdraw attempt failed (monitoring). */
  long countByStatusInAndLastErrorIsNotNull(Collection<WorklistStatus> statuses);

  /** Next value of the accession number sequence (unique across restarts and instances). */
  @Query(value = "SELECT nextval('worklist_accession_seq')", nativeQuery = true)
  long nextAccessionSequence();
}
