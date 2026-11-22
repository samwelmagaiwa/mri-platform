package mnh.mri.mwl;

import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;
import java.util.Optional;
import java.util.Set;
import mnh.mri.fhir.order.FhirOrderRepository;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.his.HisOrderStatus;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistSource;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClientException;

/**
 * Keeps the Orthanc worklist in step with {@code worklist_entries}. Each run works from
 * the current state of both sides, so it recovers by itself after an outage of either:
 *
 * <ol>
 *   <li>import new HIS / FHIR orders;</li>
 *   <li>complete open entries whose study has arrived (StudyInstanceUID, then accession);</li>
 *   <li>expire open entries not performed in time;</li>
 *   <li>withdraw closed entries still on Orthanc;</li>
 *   <li>re-publish entries Orthanc lost, publish new ones.</li>
 * </ol>
 */
@Component
@ConditionalOnProperty(name = "mwl.enabled", havingValue = "true", matchIfMissing = true)
public class WorklistSyncJob {

  private static final Logger log = LoggerFactory.getLogger(WorklistSyncJob.class);
  private static final Set<WorklistStatus> OPEN = EnumSet.of(WorklistStatus.SCHEDULED, WorklistStatus.PUBLISHED);
  private static final Set<WorklistStatus> CLOSED =
      EnumSet.of(WorklistStatus.COMPLETED, WorklistStatus.CANCELLED, WorklistStatus.EXPIRED);

  private final WorklistEntryRepository repo;
  private final WorklistEntryService entryService;
  private final StudyRepository studyRepo;
  private final HisOrderRepository hisOrders;
  private final FhirOrderRepository fhirOrders;
  private final OrthancClient orthanc;
  private final Duration expireAfter;
  private final Duration publishAhead;

  public WorklistSyncJob(
      WorklistEntryRepository repo,
      WorklistEntryService entryService,
      StudyRepository studyRepo,
      HisOrderRepository hisOrders,
      FhirOrderRepository fhirOrders,
      OrthancClient orthanc,
      @Value("${mwl.expire-after-hours:36}") long expireAfterHours,
      @Value("${mwl.publish-ahead-days:7}") long publishAheadDays) {
    this.repo = repo;
    this.entryService = entryService;
    this.studyRepo = studyRepo;
    this.hisOrders = hisOrders;
    this.fhirOrders = fhirOrders;
    this.orthanc = orthanc;
    this.expireAfter = Duration.ofHours(expireAfterHours);
    this.publishAhead = Duration.ofDays(publishAheadDays);
  }

  private volatile Result lastResult;

  /** Last completed run, for monitoring (null until the first one). */
  public Result lastResult() {
    return lastResult;
  }

  /** Summary of one run (for logs and tests). */
  public record Result(int imported, int completed, int expired, int withdrawn, int published, int failed) {}

  @Scheduled(initialDelayString = "${mwl.initial-delay-ms:20000}", fixedDelayString = "${mwl.sync-interval-ms:30000}")
  public void scheduledRun() {
    try {
      Result r = sync();
      if (r.imported() + r.completed() + r.expired() + r.withdrawn() + r.published() + r.failed() > 0) {
        log.info("Worklist sync: {}", r);
      }
    } catch (RestClientException e) {
      log.warn("Worklist sync skipped — Orthanc unreachable: {}", e.getMessage());
    }
  }

  /** Synchronized: a manual "sync now" must not run alongside the scheduled run. */
  public synchronized Result sync() {
    int imported = entryService.importFromOrders();
    Instant now = Instant.now();
    int completed = 0, expired = 0, withdrawn = 0, published = 0, failed = 0;

    // 2 + 3: close open entries
    for (WorklistEntry e : repo.findByStatusIn(OPEN)) {
      Optional<Study> study = findStudy(e);
      if (study.isPresent()) {
        complete(e, study.get(), now);
        completed++;
      } else if (e.getScheduledStart().plus(expireAfter).isBefore(now)) {
        e.setStatus(WorklistStatus.EXPIRED);
        repo.save(e);
        expired++;
      }
    }

    // Orthanc's current items (throws if Orthanc is down: the run is skipped and retried)
    Set<String> onOrthanc = orthanc.listWorklistIds();

    // 4: withdraw closed entries
    for (WorklistEntry e : repo.findByStatusInAndOrthancWorklistIdIsNotNull(CLOSED)) {
      try {
        orthanc.deleteWorklist(e.getOrthancWorklistId());
        e.setOrthancWorklistId(null);
        e.setLastError(null);
        withdrawn++;
      } catch (RestClientException ex) {
        e.setLastError("Withdraw failed: " + ex.getMessage());
        failed++;
      }
      repo.save(e);
    }

    // 5: (re)publish open entries due within the publishing window
    Instant horizon = now.plus(publishAhead);
    for (WorklistEntry e : repo.findByStatusIn(OPEN)) {
      boolean lost = e.getOrthancWorklistId() != null && !onOrthanc.contains(e.getOrthancWorklistId());
      if (lost) {
        log.warn("Worklist item for entry {} missing on Orthanc — re-publishing", e.getId());
        e.setOrthancWorklistId(null);
        e.setStatus(WorklistStatus.SCHEDULED);
      }
      if (e.getOrthancWorklistId() != null || e.getScheduledStart().isAfter(horizon)) {
        if (lost) repo.save(e);
        continue;
      }
      try {
        e.setOrthancWorklistId(orthanc.createWorklist(WorklistTagBuilder.tags(e, entryService.zone())));
        e.setStatus(WorklistStatus.PUBLISHED);
        e.setLastError(null);
        published++;
      } catch (RestClientException ex) {
        e.setLastError("Publish failed: " + ex.getMessage());
        failed++;
      }
      repo.save(e);
    }
    Result result = new Result(imported, completed, expired, withdrawn, published, failed);
    lastResult = result;
    return result;
  }

  private Optional<Study> findStudy(WorklistEntry e) {
    Optional<Study> byUid = studyRepo.findFirstByStudyInstanceUidAndDeletedAtIsNull(e.getStudyInstanceUid());
    return byUid.isPresent() ? byUid : studyRepo.findFirstByAccessionNumberAndDeletedAtIsNull(e.getAccessionNumber());
  }

  private void complete(WorklistEntry e, Study study, Instant now) {
    e.setStatus(WorklistStatus.COMPLETED);
    e.setStudyId(study.getId());
    e.setCompletedAt(now);
    repo.save(e);
    log.info("Worklist entry {} completed by study {} (accession {})", e.getId(), study.getId(),
        e.getAccessionNumber());
    // Close the source order as well, when it is still open.
    try {
      if (e.getSource() == WorklistSource.HIS) {
        hisOrders.findByExternalOrderId(e.getSourceOrderId()).ifPresent(o -> {
          if (o.getStatus() != HisOrderStatus.COMPLETED && o.getStatus() != HisOrderStatus.CANCELLED) {
            o.setStatus(HisOrderStatus.COMPLETED);
            hisOrders.save(o);
          }
        });
      } else if (e.getSource() == WorklistSource.FHIR) {
        fhirOrders.findById(java.util.UUID.fromString(e.getSourceOrderId())).ifPresent(o -> {
          if (o.getStudyId() == null) {
            o.setStudyId(study.getId());
            o.setStatus("MATCHED");
            o.setMatchedAt(now);
            fhirOrders.save(o);
          }
        });
      }
    } catch (RuntimeException ex) {
      log.warn("Could not close source order {} {}: {}", e.getSource(), e.getSourceOrderId(), ex.getMessage());
    }
  }
}
