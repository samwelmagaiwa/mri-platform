package mnh.mri.study;

import java.util.concurrent.CompletableFuture;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.dto.StudySummaryDto;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.OrthancStudyInfo;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Registers an Orthanc study in the platform database.
 *
 * <p>Single entry point shared by the Orthanc webhook, the admin PACS sync and the scheduled
 * reconciliation job, so every ingestion path behaves identically. Idempotent: ingesting a study
 * that is already registered refreshes its metadata instead of failing.
 */
@Service
public class StudyIngestionService {

  private static final Logger log = LoggerFactory.getLogger(StudyIngestionService.class);
  private static final int ENRICHMENT_ATTEMPTS = 10;
  private static final long ENRICHMENT_BACKOFF_MS = 3_000L;

  private final StudyService studyService;
  private final OrthancClient orthancClient;

  public StudyIngestionService(StudyService studyService, OrthancClient orthancClient) {
    this.studyService = studyService;
    this.orthancClient = orthancClient;
  }

  public enum Outcome {
    REGISTERED,
    ALREADY_REGISTERED
  }

  /** Result of an ingestion; {@code study} is set only when a new record was created. */
  public record IngestResult(Outcome outcome, StudySummaryDto study) {}

  /**
   * Asynchronous variant used by the Orthanc webhook.
   *
   * <p>Orthanc blocks while its Lua {@code OnStableStudy} hook waits for the HTTP reply, so the
   * API must not call back into Orthanc before answering — doing so stalls both sides until
   * Orthanc's HTTP timeout (60 s). The webhook therefore acknowledges immediately and the
   * ingestion runs here on the async executor. Failures are logged; the scheduled
   * reconciliation job retries anything that did not get registered.
   */
  @Async
  public void ingestAsync(String orthancId) {
    try {
      ingest(orthancId);
    } catch (Exception e) {
      log.warn("Async ingestion failed for orthancId={} (reconciliation will retry): {}",
          orthancId, e.getMessage());
    }
  }

  /**
   * Fetches the study's DICOM metadata from Orthanc and creates the study record.
   *
   * <p>If Orthanc metadata is incomplete the study is created as {@code PROCESSING} and enriched
   * in the background. If the study already exists its metadata is refreshed asynchronously
   * (a late-arriving series re-triggers the stable-study webhook).
   */
  public IngestResult ingest(String orthancId) {
    OrthancStudyInfo info = orthancClient.fetchStudy(orthancId);

    StudyCreateDto dto = info != null
        ? new StudyCreateDto(orthancId, info.patientId(), info.patientName(), info.studyDate(),
            info.description(), info.accessionNumber(), info.modality())
        : new StudyCreateDto(orthancId, null, null, null, null, null, null);

    String studyInstanceUid = info != null ? info.studyInstanceUid() : null;
    short seriesCount = (short) (info != null ? info.seriesCount() : 0);
    int imageCount = info != null ? info.imageCount() : 0;
    StudyStatus initialStatus =
        studyInstanceUid != null ? StudyStatus.RECEIVED : StudyStatus.PROCESSING;

    try {
      StudySummaryDto created =
          studyService.createStudy(dto, studyInstanceUid, seriesCount, imageCount, initialStatus);
      log.info("Study registered from Orthanc: id={} orthancId={} status={}",
          created.id(), orthancId, initialStatus);
      if (initialStatus == StudyStatus.PROCESSING) {
        enrichWithRetryAsync(orthancId);
      }
      return new IngestResult(Outcome.REGISTERED, created);

    } catch (ResponseStatusException ex) {
      if (ex.getStatusCode() != HttpStatus.CONFLICT) {
        throw ex;
      }
      refreshAsync(orthancId);
      return new IngestResult(Outcome.ALREADY_REGISTERED, null);

    } catch (DataIntegrityViolationException ex) {
      // Concurrent ingestion (e.g. webhook and reconciliation) won the unique(orthanc_id) race.
      log.debug("Study {} registered concurrently by another ingestion path", orthancId);
      return new IngestResult(Outcome.ALREADY_REGISTERED, null);
    }
  }

  private void refreshAsync(String orthancId) {
    CompletableFuture.runAsync(() -> {
      try {
        studyService.enrichStudyFromOrthanc(orthancId);
      } catch (Exception e) {
        log.warn("Metadata refresh failed for orthancId={}: {}", orthancId, e.getMessage());
      }
    });
  }

  private void enrichWithRetryAsync(String orthancId) {
    CompletableFuture.runAsync(() -> {
      for (int attempt = 1; attempt <= ENRICHMENT_ATTEMPTS; attempt++) {
        try {
          Thread.sleep(attempt * ENRICHMENT_BACKOFF_MS);
          studyService.enrichStudyFromOrthanc(orthancId);
          if (studyService.isEnriched(orthancId)) {
            log.info("Background enrichment succeeded for orthancId={} on attempt {}",
                orthancId, attempt);
            return;
          }
        } catch (InterruptedException e) {
          Thread.currentThread().interrupt();
          return;
        } catch (Exception e) {
          log.warn("Background enrichment attempt {} failed for orthancId={}: {}",
              attempt, orthancId, e.getMessage());
        }
      }
      log.warn("Background enrichment gave up for orthancId={} after {} attempts",
          orthancId, ENRICHMENT_ATTEMPTS);
    });
  }
}
