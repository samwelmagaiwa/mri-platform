package mnh.mri.mwl;

import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Collectors;
import mnh.mri.audit.AuditService;
import mnh.mri.fhir.order.FhirOrderRepository;
import mnh.mri.his.HisOrder;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.his.HisOrderStatus;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.mwl.entity.WorklistSource;
import mnh.mri.mwl.entity.WorklistStatus;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.settings.SettingKey;
import mnh.mri.settings.SystemSettings;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.EventListener;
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
 *   <li>cancel open entries whose HIS order has been cancelled;</li>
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
  /** Expiry and publish-ahead window (System Settings, read live). */
  private final SystemSettings settings;
  private final AuditService audit;

  public WorklistSyncJob(
      WorklistEntryRepository repo,
      WorklistEntryService entryService,
      StudyRepository studyRepo,
      HisOrderRepository hisOrders,
      FhirOrderRepository fhirOrders,
      OrthancClient orthanc,
      SystemSettings settings,
      AuditService audit) {
    this.repo = repo;
    this.entryService = entryService;
    this.studyRepo = studyRepo;
    this.hisOrders = hisOrders;
    this.fhirOrders = fhirOrders;
    this.orthanc = orthanc;
    this.settings = settings;
    this.audit = audit;
  }

  private volatile Result lastResult;

  /**
   * Cooldown for event-driven syncs: prevents a flood of STAT bookings from
   * triggering a sync on every single one. AtomicReference for a lock-free CAS update.
   */
  private final AtomicReference<Instant> lastEventSync = new AtomicReference<>(Instant.EPOCH);
  private static final Duration EVENT_SYNC_COOLDOWN = Duration.ofSeconds(3);

  /** Last completed run, for monitoring (null until the first one). */
  public Result lastResult() {
    return lastResult;
  }

  /** Summary of one run (for logs and tests). */
  public record Result(int imported, int completed, int expired, int withdrawn, int published, int failed) {}

  /**
   * Default interval reduced to 8 seconds so entries are visible on scanner consoles
   * within one polling cycle (IHE SWF recommends ≤ 60 s; scanners typically poll every
   * 30–60 s, so 8 s gives us at least 3–7 sync cycles per scanner poll).
   */
  @Scheduled(initialDelayString = "${mwl.initial-delay-ms:10000}", fixedDelayString = "${mwl.sync-interval-ms:8000}")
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

  /**
   * Reacts to {@link SyncNowEvent} published when a STAT order arrives.
   * Runs the sync cycle asynchronously (fire-and-forget) so the booking
   * request is not held while Orthanc is called.  A 3-second cooldown
   * prevents back-to-back event storms from saturating the connection pool.
   */
  @EventListener
  public void onSyncNow(SyncNowEvent event) {
    Instant now = Instant.now();
    Instant last = lastEventSync.get();
    if (Duration.between(last, now).compareTo(EVENT_SYNC_COOLDOWN) > 0
        && lastEventSync.compareAndSet(last, now)) {
      CompletableFuture.runAsync(this::scheduledRun);
      log.debug("Fast sync triggered by SyncNowEvent");
    }
  }

  /** Synchronized: a manual "sync now" must not run alongside the scheduled run. */
  public synchronized Result sync() {
    int imported = entryService.importFromOrders();
    Instant now = Instant.now();
    int completed = 0, expired = 0, withdrawn = 0, published = 0, failed = 0;

    // 2 + 3: close open entries
    List<WorklistEntry> open = repo.findByStatusIn(OPEN);
    Set<String> cancelledOrders = cancelledInHis(open);
    for (WorklistEntry e : open) {
      Optional<Study> study = findStudy(e);
      if (study.isPresent()) {
        complete(e, study.get(), now);
        completed++;
      } else if (e.getSource() == WorklistSource.HIS && cancelledOrders.contains(e.getSourceOrderId())) {
        cancelAsInHis(e);
      } else if (e.getScheduledStart().plus(settings.duration(SettingKey.MWL_EXPIRE_AFTER_HOURS)).isBefore(now)) {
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
    Instant horizon = now.plus(settings.duration(SettingKey.MWL_PUBLISH_AHEAD_DAYS));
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

  /** The order numbers among these entries that the HIS has since cancelled. */
  private Set<String> cancelledInHis(List<WorklistEntry> entries) {
    List<String> orderIds = entries.stream()
        .filter(e -> e.getSource() == WorklistSource.HIS)
        .map(WorklistEntry::getSourceOrderId)
        .toList();
    if (orderIds.isEmpty()) return Set.of();
    return hisOrders.findByStatusAndExternalOrderIdIn(HisOrderStatus.CANCELLED, orderIds).stream()
        .map(HisOrder::getExternalOrderId)
        .collect(Collectors.toSet());
  }

  /** The withdrawal step of the same run takes it off the scanners. */
  private void cancelAsInHis(WorklistEntry e) {
    e.setStatus(WorklistStatus.CANCELLED);
    e.setCancelReason("Cancelled in HIS");
    repo.save(e);
    audit.log("WORKLIST_ENTRY_CANCELLED", "SUCCESS", null, "worklist_entry", e.getId().toString(), null, null);
    log.info("Worklist entry {} cancelled: its order was cancelled in HIS (accession {})", e.getId(),
        e.getAccessionNumber());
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
