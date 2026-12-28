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

  /**
   * One row per model name, across its versions: name, jobs, accepted jobs, mean turnaround in ms, completed jobs.
   * AVG skips the NULL of a job that has not completed, and is 0 when none has; the last column says how many the
   * mean covers, so that means can be combined.
   */
  @Query(value = """
      SELECT COALESCE(mv.name, 'unknown')                     AS model_name,
             COUNT(aj.id)                                      AS total,
             COUNT(aj.id) FILTER (WHERE aj.accepted = true)   AS accepted,
             COALESCE(AVG(EXTRACT(EPOCH FROM (aj.completed_at - aj.requested_at)) * 1000), 0)
                                                               AS avg_turnaround_ms,
             COUNT(aj.completed_at)                            AS completed
        FROM analysis_jobs aj
        LEFT JOIN model_versions mv ON mv.id = aj.model_version_id
       GROUP BY mv.name
      """, nativeQuery = true)
  List<Object[]> analyticsPerModel();
}
