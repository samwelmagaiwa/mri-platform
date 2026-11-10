package mnh.mri.series.repository;

import java.util.List;
import java.util.UUID;
import mnh.mri.series.entity.Series;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface SeriesRepository extends JpaRepository<Series, UUID> {

  List<Series> findByStudyIdOrderBySeriesNumberAsc(UUID studyId);
}
