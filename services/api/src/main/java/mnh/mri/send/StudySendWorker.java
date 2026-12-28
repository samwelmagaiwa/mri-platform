package mnh.mri.send;

import jakarta.annotation.PreDestroy;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * Runs queued C-STORE jobs: PENDING → IN_PROGRESS → DONE or FAILED.
 *
 * <p>Sends run on their own small pool: one can take minutes, and they must not hold up the shared {@code @Async}
 * executor, which also writes the audit log.
 */
@Component
public class StudySendWorker {

  private static final Logger log = LoggerFactory.getLogger(StudySendWorker.class);

  /** Below the five connections the Orthanc client allows for transfers, so uploads still get one. */
  private static final int SENDERS = 3;

  private final StudySendJobRepository jobRepo;
  private final OrthancClient orthancClient;
  private final Instant startedAt = Instant.now();
  private final ExecutorService executor =
      Executors.newFixedThreadPool(SENDERS, Thread.ofPlatform().name("c-store-", 1).factory());

  public StudySendWorker(StudySendJobRepository jobRepo, OrthancClient orthancClient) {
    this.jobRepo = jobRepo;
    this.orthancClient = orthancClient;
  }

  /** Call only once the job row is committed: the sender reads it in its own transaction. */
  public void submit(UUID jobId) {
    executor.execute(() -> run(jobId));
  }

  /** A restart loses the queue: end what it left open, so no job looks in progress for ever. */
  @EventListener(ApplicationReadyEvent.class)
  public void failInterruptedSends() {
    // Only jobs older than this process: requests can already be queuing new ones.
    var open = List.of(StudySendJob.Status.PENDING, StudySendJob.Status.IN_PROGRESS);
    for (StudySendJob job : jobRepo.findByStatusInAndCreatedAtBefore(open, startedAt)) {
      fail(job, "Interrupted by a server restart. Send the study again.");
      log.warn("C-STORE job {} was interrupted by a restart", job.getId());
    }
  }

  void run(UUID jobId) {
    StudySendJob job = jobRepo.findWithStudyById(jobId).orElse(null);
    if (job == null || job.getStatus() != StudySendJob.Status.PENDING) return;
    // It may have been moved to the recycle bin while it waited.
    if (job.getStudy().getDeletedAt() != null) {
      fail(job, "The study was deleted before it could be sent.");
      return;
    }
    // Keep using this instance: the one save() returns would not have the study loaded.
    job.setStatus(StudySendJob.Status.IN_PROGRESS);
    jobRepo.save(job);

    String orthancId = job.getStudy().getOrthancId();
    try {
      orthancClient.sendStudyToModality(orthancId, job.getNodeName());
    } catch (Exception e) {
      log.warn("C-STORE failed study={} node={}: {}", orthancId, job.getNodeName(), e.getMessage());
      fail(job, e.getMessage());
      return;
    }
    finish(job, StudySendJob.Status.DONE);
    log.info("C-STORE sent study={} to node={}", orthancId, job.getNodeName());
  }

  @PreDestroy
  void shutdown() {
    executor.shutdownNow();
  }

  private void fail(StudySendJob job, String reason) {
    job.setErrorMessage(reason);
    finish(job, StudySendJob.Status.FAILED);
  }

  private void finish(StudySendJob job, StudySendJob.Status status) {
    job.setStatus(status);
    job.setCompletedAt(Instant.now());
    jobRepo.save(job);
  }
}
