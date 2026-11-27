package mnh.mri.webhook;

import java.util.List;
import java.util.Set;
import mnh.mri.study.StudyIngestionService;
import mnh.mri.study.StudyIngestionService.Outcome;
import mnh.mri.study.repository.StudyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientException;

/**
 * Safety net for the Orthanc → API webhook.
 *
 * <p>If the API is down or restarting when Orthanc fires {@code OnStableStudy}, the notification
 * is lost and the study would never reach the worklist. This job periodically diffs Orthanc's
 * study list against the database and ingests any stable study that is missing. Studies still
 * being received (not yet stable) are skipped; the webhook or the next run will pick them up.
 */
@Component
@ConditionalOnProperty(name = "orthanc.reconcile.enabled", havingValue = "true", matchIfMissing = true)
public class OrthancReconciliationJob {

  private static final Logger log = LoggerFactory.getLogger(OrthancReconciliationJob.class);

  private final OrthancClient orthancClient;
  private final StudyRepository studyRepo;
  private final StudyIngestionService ingestionService;

  public OrthancReconciliationJob(
      OrthancClient orthancClient,
      StudyRepository studyRepo,
      StudyIngestionService ingestionService) {
    this.orthancClient = orthancClient;
    this.studyRepo = studyRepo;
    this.ingestionService = ingestionService;
  }

  /** Last completed run (null until the first one) and when it succeeded — for monitoring. */
  private volatile Result lastResult;
  private volatile java.time.Instant lastSuccessAt;

  public Result lastResult() {
    return lastResult;
  }

  public java.time.Instant lastSuccessAt() {
    return lastSuccessAt;
  }

  /** Summary of one reconciliation run. */
  public record Result(int missing, int registered, int notYetStable, int failed) {}

  @Scheduled(
      initialDelayString = "${orthanc.reconcile.initial-delay-ms:60000}",
      fixedDelayString = "${orthanc.reconcile.interval-ms:300000}")
  public void scheduledRun() {
    try {
      Result r = reconcile();
      lastResult = r;
      lastSuccessAt = java.time.Instant.now();
      if (r.missing() > 0) {
        log.info("Orthanc reconciliation: missing={} registered={} notYetStable={} failed={}",
            r.missing(), r.registered(), r.notYetStable(), r.failed());
      }
    } catch (RestClientException e) {
      log.warn("Orthanc reconciliation skipped — Orthanc unreachable: {}", e.getMessage());
    }
  }

  /**
   * Ingests every stable Orthanc study that has no database record.
   *
   * @throws RestClientException if the Orthanc study list cannot be fetched
   */
  public Result reconcile() {
    List<String> orthancIds = orthancClient.listStudyIds();
    Set<String> known = studyRepo.findAllOrthancIds();
    List<String> missing = orthancIds.stream().filter(id -> !known.contains(id)).toList();

    int registered = 0;
    int notYetStable = 0;
    int failed = 0;
    for (String orthancId : missing) {
      try {
        if (!orthancClient.isStudyStable(orthancId)) {
          notYetStable++;
          continue;
        }
        if (ingestionService.ingest(orthancId).outcome() == Outcome.REGISTERED) {
          registered++;
          log.info("Reconciliation registered study missed by webhook: orthancId={}", orthancId);
        }
      } catch (Exception e) {
        failed++;
        log.warn("Reconciliation failed for orthancId={}: {}", orthancId, e.getMessage());
      }
    }
    return new Result(missing.size(), registered, notYetStable, failed);
  }
}
