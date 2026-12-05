package mnh.mri.analysis.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.analysis.entity.AnalysisJob;
import mnh.mri.analysis.entity.AnalysisJobStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface AnalysisJobRepository extends JpaRepository<AnalysisJob, UUID> {

  Optional<AnalysisJob> findTopByStudyIdOrderByRequestedAtDesc(UUID studyId);

  List<AnalysisJob> findByStatusIn(List<AnalysisJobStatus> statuses);

  long countByStatus(AnalysisJobStatus status);

  List<AnalysisJob> findByStatusInAndAttemptCountLessThan(
      List<AnalysisJobStatus> statuses, short maxAttempts);

  List<AnalysisJob> findByStatusInAndAttemptCountGreaterThanEqual(
      List<AnalysisJobStatus> statuses, short maxAttempts);

  /** Jobs that are retryable AND whose back-off delay has elapsed (T3-05). */
  @Query("""
      SELECT aj FROM AnalysisJob aj
       WHERE aj.status IN :statuses
         AND aj.attemptCount < :maxAttempts
         AND (aj.nextRetryAt IS NULL OR aj.nextRetryAt <= :now)
      """)
  List<AnalysisJob> findRetryableNow(
      @Param("statuses") List<AnalysisJobStatus> statuses,
      @Param("maxAttempts") short maxAttempts,
      @Param("now") java.time.Instant now);

  @Modifying
  @Query("DELETE FROM AnalysisJob aj WHERE aj.study.id = :studyId")
  int deleteByStudyId(@Param("studyId") UUID studyId);

  @Query(value = """
      SELECT COALESCE(mv.model_id, 'unknown')                 AS model_name,
             COUNT(aj.id)                                      AS total,
             COUNT(aj.id) FILTER (WHERE aj.accepted = true)   AS accepted,
             COALESCE(AVG(EXTRACT(EPOCH FROM (aj.completed_at - aj.requested_at)) * 1000
               FILTER (WHERE aj.completed_at IS NOT NULL)), 0) AS avg_turnaround_ms
        FROM analysis_jobs aj
        LEFT JOIN model_versions mv ON mv.id = aj.model_version_id
       GROUP BY mv.model_id
      """, nativeQuery = true)
  List<Object[]> analyticsPerModel();
}
