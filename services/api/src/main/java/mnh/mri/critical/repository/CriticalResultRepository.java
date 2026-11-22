package mnh.mri.critical.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.critical.entity.CriticalResult;
import mnh.mri.critical.entity.CriticalStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface CriticalResultRepository extends JpaRepository<CriticalResult, UUID> {

  Optional<CriticalResult> findByAckTokenHash(String ackTokenHash);

  List<CriticalResult> findByStatusAndNextEscalationAtLessThanEqual(CriticalStatus status, Instant now);

  List<CriticalResult> findByStatusOrderByAckDueAtAsc(CriticalStatus status);

  List<CriticalResult> findByStudyIdOrderByFlaggedAtDesc(UUID studyId);

  List<CriticalResult> findByFlaggedAtAfterOrderByFlaggedAtDesc(Instant since);

  long countByStatus(CriticalStatus status);

  long countByStatusAndAckDueAtBefore(CriticalStatus status, Instant now);
}
