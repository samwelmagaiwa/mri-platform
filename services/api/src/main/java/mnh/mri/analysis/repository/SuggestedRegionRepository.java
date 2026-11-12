package mnh.mri.analysis.repository;

import java.util.List;
import java.util.UUID;
import mnh.mri.analysis.entity.SuggestedRegion;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface SuggestedRegionRepository extends JpaRepository<SuggestedRegion, UUID> {

  List<SuggestedRegion> findByJobIdOrderByCreatedAtAsc(UUID jobId);

  @Modifying
  @Query("DELETE FROM SuggestedRegion sr WHERE sr.job.id IN " +
         "(SELECT aj.id FROM AnalysisJob aj WHERE aj.study.id = :studyId)")
  int deleteByStudyId(@Param("studyId") UUID studyId);
}
