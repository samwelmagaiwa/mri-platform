package mnh.mri.report.repository;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface ReportRepository extends JpaRepository<Report, UUID> {

  Optional<Report> findByStudyId(UUID studyId);

  /** The report, its row locked until the transaction ends. */
  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("SELECT r FROM Report r WHERE r.id = :id")
  Optional<Report> lockById(@Param("id") UUID id);

  /** Records the SR that holds the report in the PACS; the report itself, and its update time, stay as they were. */
  @Modifying
  @Query("UPDATE Report r SET r.srSeriesInstanceUid = :series, r.srSopInstanceUid = :sop, "
      + "r.srAddendumCount = :addenda, r.srStoredAt = :at WHERE r.id = :id")
  void recordSr(
      @Param("id") UUID id,
      @Param("series") String seriesInstanceUid,
      @Param("sop") String sopInstanceUid,
      @Param("addenda") int addenda,
      @Param("at") Instant at);

  /** Signed reports with no recorded SR, or with one that lacks a later addendum; oldest signature first. */
  @Query("SELECT r.id FROM Report r WHERE r.status = mnh.mri.report.entity.ReportStatus.SIGNED "
      + "AND (r.srAddendumCount IS NULL "
      + "OR r.srAddendumCount < (SELECT COUNT(a) FROM Addendum a WHERE a.report = r)) "
      + "ORDER BY r.signedAt")
  List<UUID> findIdsWithoutCurrentSr();

  @Modifying
  @Query("DELETE FROM Report r WHERE r.study.id = :studyId")
  int deleteByStudyId(@Param("studyId") UUID studyId);

  long countByStatusAndSignedAtAfter(ReportStatus status, Instant since);

  @Query(value = """
      SELECT COALESCE(AVG(EXTRACT(EPOCH FROM (r.signed_at - s.received_at))), -1)
      FROM reports r
      JOIN studies s ON r.study_id = s.id
      WHERE r.status = 'SIGNED'
        AND r.signed_at > NOW() - INTERVAL '30 days'
      """, nativeQuery = true)
  double avgTurnaroundSecondsLast30Days();
}
