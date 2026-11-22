package mnh.mri.burn;

import jakarta.annotation.PreDestroy;
import java.io.IOException;
import java.nio.file.Path;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import mnh.mri.audit.AuditService;
import mnh.mri.burn.DiscImageBuilder.DiscTree;
import mnh.mri.burn.device.BurnCancelledException;
import mnh.mri.burn.device.BurnException;
import mnh.mri.burn.device.BurnSpec;
import mnh.mri.burn.device.CancellationToken;
import mnh.mri.burn.device.DiscBurner;
import mnh.mri.burn.device.FileTrees;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Runs burn jobs: PREPARING (export + layout + hand-off) → [WAITING_FOR_DISC] → WRITING →
 * VERIFYING → DONE.
 *
 * <p>Jobs run on a dedicated pool with one thread per configured drive (the database
 * already guarantees one active job per drive), so long burns never starve the shared
 * {@code @Async} executor. Every outcome ends the job in a terminal status with an
 * operator-readable message, removes the staging folder and is written to the audit log.
 */
@Component
public class BurnJobWorker {

  private static final Logger log = LoggerFactory.getLogger(BurnJobWorker.class);
  static final String NO_BURNER = "No disc burner is configured on this server.";

  private final BurnJobRepository repo;
  private final StudyRepository studyRepo;
  private final DiscImageBuilder builder;
  private final Optional<DiscBurner> burner;
  private final AuditService audit;
  private final Path stagingRoot;
  private final ExecutorService executor;
  private final Map<UUID, CancellationToken> tokens = new ConcurrentHashMap<>();

  public BurnJobWorker(BurnJobRepository repo, StudyRepository studyRepo, DiscImageBuilder builder,
      Optional<DiscBurner> burner, AuditService audit, BurnerProperties props) {
    this.repo = repo;
    this.studyRepo = studyRepo;
    this.builder = builder;
    this.burner = burner;
    this.audit = audit;
    this.stagingRoot = props.workDir().resolve("jobs");
    this.executor = Executors.newFixedThreadPool(Math.max(1, props.drives().size()),
        Thread.ofPlatform().name("disc-burn-", 1).factory());
  }

  /** Queues a job created in QUEUED status. Cancellation works from this moment on. */
  public void submit(UUID jobId) {
    tokens.put(jobId, new CancellationToken());
    executor.execute(() -> run(jobId));
  }

  /** Signals a job queued or running in this process; {@code false} if there is none. */
  public boolean cancel(UUID jobId) {
    CancellationToken token = tokens.get(jobId);
    if (token == null) {
      return false;
    }
    token.cancel();
    return true;
  }

  @PreDestroy
  void shutdown() {
    executor.shutdownNow();   // interrupts burns; restart recovery marks them FAILED
  }

  /** Runs one job to a terminal status on the calling thread. Never throws. */
  void run(UUID jobId) {
    CancellationToken token = tokens.computeIfAbsent(jobId, id -> new CancellationToken());
    Path staging = stagingRoot.resolve(jobId.toString());
    try {
      BurnJob job = repo.findById(jobId).orElse(null);
      if (job == null || job.getStatus() != BurnStatus.QUEUED) {
        return;
      }
      if (job.isCancelRequested()) {
        token.cancel();
      }
      execute(job, new Stage(jobId), staging, token);
    } finally {
      tokens.remove(jobId);
      deleteQuietly(staging);
    }
  }

  private void execute(BurnJob job, Stage stage, Path staging, CancellationToken token) {
    try {
      token.throwIfCancelled();
      DiscBurner disc = burner.orElseThrow(() -> new BurnException(NO_BURNER));
      Study study = studyRepo.findById(job.getStudyId())
          .filter(s -> s.getDeletedAt() == null && s.getOrthancId() != null)
          .orElseThrow(() -> new BurnException("The study was deleted or is no longer in the PACS."));

      stage.enter(BurnStatus.PREPARING);
      DiscTree tree = builder.build(study, staging, f -> stage.report(0.8 * f), token);
      if (!tree.reportIncluded() && !job.isWithoutReportConfirmed()) {
        throw new BurnException("The report for this study is not signed, so it cannot go on the disc. "
            + "Sign the report and burn again, or confirm burning the images only.");
      }
      DiscCapacity.refusal(tree.footprintBytes(), job.getMedia()).ifPresent(reason -> {
        throw new BurnException(reason);
      });
      repo.recordDiscContents(job.getId(), tree.volumeId(), tree.footprintBytes(), tree.fileCount(),
          tree.reportIncluded());
      BurnSpec spec = new BurnSpec(job.getId(), job.getDrive(), tree.root(), tree.volumeId(), job.getMedia(),
          tree.footprintBytes(), tree.contentBytes());

      disc.stage(spec, f -> stage.report(0.8 + 0.2 * f), token);
      disc.awaitBlankDisc(spec, stage::waitForDisc, token);
      stage.enter(BurnStatus.WRITING);
      disc.write(spec, stage::report, token);
      stage.enter(BurnStatus.VERIFYING);
      disc.verify(spec, stage::report, token);
      stage.complete();
      disc.eject(job.getDrive());

      audit(job, job.isSimulated() ? "STUDY_BURN_SIMULATED" : "STUDY_BURN_COMPLETED", "SUCCESS");
      if (tree.reportIncluded()) {
        audit.log("REPORT_PDF_BURNED", "SUCCESS", job.getRequestedBy(), "report", tree.reportId().toString(),
            null, null);
      }
      log.info("Burn job {} done: {} files, {} bytes on {}{}", job.getId(), tree.fileCount(),
          tree.footprintBytes(), job.getDrive(), job.isSimulated() ? " (simulated)" : "");
    } catch (BurnCancelledException e) {
      BurnStatus during = stage.status;
      stage.abort(BurnStatus.CANCELLED, cancelMessage(during));
      audit(job, "STUDY_BURN_CANCELLED", "FAILURE");
      log.info("Burn job {} cancelled during {}", job.getId(), during);
    } catch (BurnException e) {
      BurnStatus during = stage.status;
      stage.abort(BurnStatus.FAILED, e.getMessage());
      audit(job, "STUDY_BURN_FAILED", "FAILURE");
      log.warn("Burn job {} failed during {}: {}", job.getId(), during, e.getMessage());
    } catch (Exception e) {
      BurnStatus during = stage.status;
      stage.abort(BurnStatus.FAILED,
          "Unexpected error (" + during.label().toLowerCase() + "). Details are in the server log.");
      audit(job, "STUDY_BURN_FAILED", "FAILURE");
      log.error("Burn job {} failed unexpectedly during {}", job.getId(), during, e);
    } finally {
      release(job.getDrive());
    }
  }

  private void release(String drive) {
    try {
      burner.ifPresent(b -> b.release(drive));
    } catch (RuntimeException e) {
      log.warn("Could not release drive {}: {}", drive, e.getMessage());
    }
  }

  static String cancelMessage(BurnStatus stage) {
    return switch (stage) {
      case WRITING -> "Cancelled while writing. The disc in the drive is probably unusable.";
      case VERIFYING -> "Cancelled during verification. The disc was written but NOT verified; "
          + "do not give it to the patient.";
      case WAITING_FOR_DISC -> "Cancelled while waiting for a blank disc. No disc was used.";
      default -> "Cancelled before writing started. No disc was used.";
    };
  }

  private void audit(BurnJob job, String action, String outcome) {
    audit.log(action, outcome, job.getRequestedBy(), "study", job.getStudyId().toString(), null, null);
  }

  private static void deleteQuietly(Path dir) {
    try {
      FileTrees.deleteRecursively(dir);
    } catch (IOException | RuntimeException e) {
      log.warn("Could not remove burn staging folder {}: {}", dir, e.getMessage());
    }
  }

  /**
   * The job's current status as this thread knows it, and the last progress written.
   * Progress may be reported from a process-output thread, hence the synchronisation.
   */
  private final class Stage {
    private final UUID id;
    private volatile BurnStatus status = BurnStatus.QUEUED;
    private int persisted;
    private boolean prompting;

    Stage(UUID id) {
      this.id = id;
    }

    void enter(BurnStatus next) {
      status.requireTransitionTo(next);
      int progress = BurnProgress.overall(next, 0);
      if (repo.transition(id, status, next, progress) != 1) {
        throw new IllegalStateException("Burn job " + id + " was changed by someone else");
      }
      synchronized (this) {
        status = next;
        persisted = progress;
      }
      if (prompting && next != BurnStatus.WAITING_FOR_DISC) {
        repo.updatePrompt(id, null);
        prompting = false;
      }
    }

    /** No suitable disc yet: move to WAITING_FOR_DISC (once) and show the operator what to do. */
    void waitForDisc(String prompt) {
      if (status == BurnStatus.PREPARING) {
        enter(BurnStatus.WAITING_FOR_DISC);
      }
      repo.updatePrompt(id, prompt);
      prompting = true;
    }

    synchronized void report(double fraction) {
      int progress = BurnProgress.overall(status, fraction);
      if (progress > persisted) {
        repo.advanceProgress(id, status, progress);
        persisted = progress;
      }
    }

    void complete() {
      status.requireTransitionTo(BurnStatus.DONE);
      if (repo.complete(id, Instant.now()) != 1) {
        throw new IllegalStateException("Burn job " + id + " was changed by someone else");
      }
      status = BurnStatus.DONE;
    }

    void abort(BurnStatus to, String message) {
      if (!status.canTransitionTo(to)) {
        return;   // already terminal
      }
      String text = message == null || message.isBlank() ? to.label() : message;
      repo.abort(id, status, to, text.length() > 2000 ? text.substring(0, 2000) : text, Instant.now());
      status = to;
    }
  }
}
