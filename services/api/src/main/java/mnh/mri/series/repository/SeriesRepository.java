package mnh.mri.series.repository;

import java.util.List;
import java.util.UUID;
import mnh.mri.series.entity.Series;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface SeriesRepository extends JpaRepository<Series, UUID> {

  List<Series> findByStudyIdOrderBySeriesNumberAsc(UUID studyId);

  List<Series> findByStudyId(UUID studyId);

  @Modifying
  @Query("DELETE FROM Series s WHERE s.study.id = :studyId")
  int deleteByStudyId(@Param("studyId") UUID studyId);
}
