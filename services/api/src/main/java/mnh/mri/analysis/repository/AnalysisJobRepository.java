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
   * One row per model name, across its versions: name, jobs, accepted jobs, mean turnaround in ms, completed jobs,
   * reviewed jobs.
   *
   * <p>A job is reviewed when it has suggested regions and a radiologist has decided on every one of them; it is
   * accepted when, in addition, none was rejected (an edited region counts as accepted). A job without regions has
   * nothing to decide on, so it is neither. Regions are summarised per job first, so that a job with several is still
   * counted, and its turnaround averaged, once.
   *
   * <p>AVG skips the NULL of a job that has not completed, and is 0 when none has; the completed column says how many
   * jobs the mean covers, so that means can be combined.
   */
  @Query(value = """
      SELECT COALESCE(mv.name, 'unknown')                     AS model_name,
             COUNT(aj.id)                                      AS total,
             COUNT(aj.id) FILTER (WHERE r.pending = 0 AND r.rejected = 0) AS accepted,
             COALESCE(AVG(EXTRACT(EPOCH FROM (aj.completed_at - aj.requested_at)) * 1000), 0)
                                                               AS avg_turnaround_ms,
             COUNT(aj.completed_at)                            AS completed,
             COUNT(aj.id) FILTER (WHERE r.pending = 0)         AS reviewed
        FROM analysis_jobs aj
        LEFT JOIN model_versions mv ON mv.id = aj.model_version_id
        LEFT JOIN (SELECT analysis_job_id,
                          COUNT(*) FILTER (WHERE review_status = 'PENDING')  AS pending,
                          COUNT(*) FILTER (WHERE review_status = 'REJECTED') AS rejected
                     FROM suggested_regions
                    GROUP BY analysis_job_id) r ON r.analysis_job_id = aj.id
       GROUP BY mv.name
      """, nativeQuery = true)
  List<Object[]> analyticsPerModel();
}
