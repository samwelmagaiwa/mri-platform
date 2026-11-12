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

  List<AnalysisJob> findByStatusInAndAttemptCountLessThan(
      List<AnalysisJobStatus> statuses, short maxAttempts);

  List<AnalysisJob> findByStatusInAndAttemptCountGreaterThanEqual(
      List<AnalysisJobStatus> statuses, short maxAttempts);

  @Modifying
  @Query("DELETE FROM AnalysisJob aj WHERE aj.study.id = :studyId")
  int deleteByStudyId(@Param("studyId") UUID studyId);
}
