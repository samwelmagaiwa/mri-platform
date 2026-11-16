package mnh.mri.share;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface StudyShareLinkRepository extends JpaRepository<StudyShareLink, UUID> {
  Optional<StudyShareLink> findByTokenHash(String tokenHash);
  List<StudyShareLink> findByStudyIdOrderByCreatedAtDesc(UUID studyId);
  List<StudyShareLink> findByExpiresAtBeforeAndRevokedAtIsNull(Instant before);
}
