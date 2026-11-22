package mnh.mri.critical.repository;

import java.util.List;
import java.util.UUID;
import mnh.mri.critical.entity.CriticalResultEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface CriticalResultEventRepository extends JpaRepository<CriticalResultEvent, UUID> {

  List<CriticalResultEvent> findByCriticalResultIdOrderByOccurredAtAsc(UUID criticalResultId);
}
