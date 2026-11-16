package mnh.mri.send;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StudySendJobRepository extends JpaRepository<StudySendJob, UUID> {
  List<StudySendJob> findByStudyIdOrderByCreatedAtDesc(UUID studyId);
}
