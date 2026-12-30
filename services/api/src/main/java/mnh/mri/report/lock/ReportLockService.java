package mnh.mri.report.lock;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import mnh.mri.study.repository.StudyRepository;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/** Lets one person at a time write a study's report. Reading it, and the images, is never restricted by this. */
@Service
public class ReportLockService {

  private final ReportLockRepository locks;
  private final StudyRepository studies;
  private final Duration lease;

  public ReportLockService(
      ReportLockRepository locks,
      StudyRepository studies,
      @Value("${report.lock.lease:PT2M}") Duration lease) {
    this.locks = locks;
    this.studies = studies;
    this.lease = lease;
  }

  /**
   * Takes or renews the caller's lease. Called by the editor while somebody works, and by every write of the
   * report inside its own transaction.
   *
   * @throws ResponseStatusException 423 while another user holds it, 404 for an unknown study
   */
  @Transactional
  public ReportLockDto claim(UUID studyId, UUID userId) {
    if (!studies.existsById(studyId)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found");
    }
    Instant now = Instant.now();
    if (locks.claim(studyId, userId, now, now.plus(lease)) == 0) {
      String holder = locks.findActive(studyId, now).map(l -> l.getUser().getUsername()).orElse("another user");
      throw new ResponseStatusException(
          HttpStatus.LOCKED, "You can't edit this report: " + holder + " is working on it now.");
    }
    return state(studyId, userId);
  }

  @Transactional(readOnly = true)
  public ReportLockDto state(UUID studyId, UUID userId) {
    return locks.findActive(studyId, Instant.now())
        .map(l -> new ReportLockDto(
            true, l.getUser().getId().equals(userId), l.getUser().getUsername(), l.getExpiresAt()))
        .orElse(ReportLockDto.FREE);
  }

  /** Gives up the caller's lease; somebody else's is left alone. */
  @Transactional
  public void release(UUID studyId, UUID userId) {
    locks.release(studyId, userId);
  }
}
