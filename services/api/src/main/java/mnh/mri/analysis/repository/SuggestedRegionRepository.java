package mnh.mri.analysis.repository;

import java.util.List;
import java.util.UUID;
import mnh.mri.analysis.entity.SuggestedRegion;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SuggestedRegionRepository extends JpaRepository<SuggestedRegion, UUID> {

  List<SuggestedRegion> findByJobIdOrderByCreatedAtAsc(UUID jobId);
}
