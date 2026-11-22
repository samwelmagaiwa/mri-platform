package mnh.mri.report.repository;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface ReportRepository extends JpaRepository<Report, UUID> {

  Optional<Report> findByStudyId(UUID studyId);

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
