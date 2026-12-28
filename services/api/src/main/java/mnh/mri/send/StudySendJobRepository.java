package mnh.mri.send;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StudySendJobRepository extends JpaRepository<StudySendJob, UUID> {
  List<StudySendJob> findByStudyIdOrderByCreatedAtDesc(UUID studyId);

  /** With the study loaded: the sender reads it on its own thread, outside any transaction. */
  @EntityGraph(attributePaths = "study")
  Optional<StudySendJob> findWithStudyById(UUID id);

  List<StudySendJob> findByStatusInAndCreatedAtBefore(Collection<StudySendJob.Status> statuses, Instant cutoff);
}
