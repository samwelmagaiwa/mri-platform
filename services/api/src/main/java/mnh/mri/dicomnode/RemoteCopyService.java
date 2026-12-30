package mnh.mri.dicomnode;

import java.time.Duration;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.dicomnode.dto.RetrieveJobDto;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

/**
 * The life of a temporary copy: its images are removed when the study has not been opened for a while, and fetched again
 * when it is. The study, its reports and everything made here stay.
 */
@Service
public class RemoteCopyService {

  private static final Logger log = LoggerFactory.getLogger(RemoteCopyService.class);
  private static final Duration NOTE_EVERY = Duration.ofMinutes(5);
  /** How long a viewer's request is held while the images come; the web server gives up at 300 seconds. */
  private static final Duration PATIENCE = Duration.ofSeconds(280);

  private final RemoteCopyStore copies;
  private final StreamRetrievalService streams;
  private final OrthancClient orthanc;
  private final StudyRepository studies;
  private final AuditService audit;
  private final Duration retention;

  public RemoteCopyService(RemoteCopyStore copies, StreamRetrievalService streams, OrthancClient orthanc,
      StudyRepository studies, AuditService audit,
      @Value("${dicom.remote-copies.retention:PT24H}") Duration retention) {
    this.copies = copies;
    this.streams = streams;
    this.orthanc = orthanc;
    this.studies = studies;
    this.audit = audit;
    this.retention = retention;
  }

  /**
   * Called before a study's images are read. Does nothing for a study that is ours; for a temporary copy, notes that it
   * is in use and, when its images are not all here, fetches them and waits.
   */
  public void ensure(String studyUid, UUID userId) {
    Instant now = Instant.now();
    // Noted before looking: from here on the removal leaves this study alone.
    copies.opened(studyUid, now, now.minus(NOTE_EVERY));
    RemoteCopyStore.Copy copy = copies.find(studyUid).orElse(null);
    if (copy == null || copy.complete()) {
      return;
    }
    // A study deleted from the platform is not brought back.
    if (studies.findByStudyInstanceUidInAndDeletedAtIsNull(Set.of(studyUid)).isEmpty()) {
      return;
    }
    StreamRetrievalService.Source source = streams.source(copy.node()).orElse(null);
    if (source == null) {
      return; // the server is no longer registered for streaming: show what there is
    }
    RetrieveJobDto job = streams.await(streams.start(source, studyUid, userId).jobId(), PATIENCE);
    if ("Failure".equals(job.state())) {
      throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, job.error());
    }
    if (!"Success".equals(job.state())) {
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
          "The images are still being fetched from " + copy.node() + "; open the study again shortly");
    }
  }

  /** {@link #ensure(String, UUID)} for a platform study; an unknown one is left to the caller to report. */
  public void ensureStudy(UUID studyId, UUID userId) {
    studies.findById(studyId).map(Study::getStudyInstanceUid).ifPresent(uid -> ensure(uid, userId));
  }

  @Scheduled(initialDelayString = "PT5M", fixedDelayString = "PT15M")
  public void removeUnused() {
    Instant cutoff = Instant.now().minus(retention);
    for (String studyUid : copies.unusedSince(cutoff)) {
      streams.unlessFetching(studyUid, () -> remove(studyUid, cutoff));
    }
  }

  private void remove(String studyUid, Instant cutoff) {
    if (!copies.release(studyUid, cutoff)) {
      return; // opened since it was listed
    }
    int removed = 0;
    int kept = 0;
    for (String id : copies.images(studyUid)) {
      try {
        orthanc.deleteInstance(id);
      } catch (HttpClientErrorException.NotFound e) {
        log.debug("Image already gone from the PACS");
      } catch (RestClientException e) {
        kept++; // tried again next time
        continue;
      }
      copies.removeImage(studyUid, id);
      removed++;
    }
    log.info("Temporary copy removed: {} images, {} could not be removed yet", removed, kept);
    audit.log("REMOTE_COPY_REMOVED", kept == 0 ? "SUCCESS" : "FAILURE", null, "study_uid", studyUid, null, null);
  }
}
