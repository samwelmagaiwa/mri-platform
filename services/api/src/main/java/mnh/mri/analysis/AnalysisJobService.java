package mnh.mri.analysis;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import mnh.mri.aimodel.AiModelService;
import mnh.mri.analysis.dto.AnalysisJobDto;
import mnh.mri.analysis.dto.SuggestedRegionDto;
import mnh.mri.analysis.entity.AnalysisJob;
import mnh.mri.analysis.entity.AnalysisJobStatus;
import mnh.mri.analysis.entity.SuggestedRegion;
import mnh.mri.analysis.repository.AnalysisJobRepository;
import mnh.mri.analysis.repository.SuggestedRegionRepository;
import mnh.mri.integration.inference.InferenceClient;
import mnh.mri.integration.inference.InferenceUnavailableException;
import mnh.mri.integration.inference.dto.InferJobResult;
import mnh.mri.integration.inference.dto.InferRegion;
import mnh.mri.integration.inference.dto.InferRequest;
import mnh.mri.model.ModelVersionService;
import mnh.mri.model.entity.ModelVersion;
import mnh.mri.settings.SettingKey;
import mnh.mri.settings.SystemSettings;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionOperations;
import org.springframework.web.server.ResponseStatusException;

@Service
public class AnalysisJobService {

  private static final Logger log = LoggerFactory.getLogger(AnalysisJobService.class);
  private static final short MAX_ATTEMPTS = 3;

  private final AnalysisJobRepository jobRepo;
  private final SuggestedRegionRepository regionRepo;
  private final StudyRepository studyRepo;
  private final ModelVersionService modelVersionService;
  private final InferenceClient inferenceClient;
  private final ObjectMapper objectMapper;
  private final AiModelService aiModelService;
  /** AI job timeout (System Settings, read live). */
  private final SystemSettings settings;
  private final TransactionOperations tx;
  private final MeterRegistry meterRegistry;

  /** Consecutive poll cycles in which a job's result could not be processed. */
  private final Map<UUID, Integer> saveFailures = new ConcurrentHashMap<>();
  private static final int MAX_SAVE_FAILURES = 3;

  public AnalysisJobService(
      AnalysisJobRepository jobRepo,
      SuggestedRegionRepository regionRepo,
      StudyRepository studyRepo,
      ModelVersionService modelVersionService,
      InferenceClient inferenceClient,
      ObjectMapper objectMapper,
      AiModelService aiModelService,
      TransactionOperations tx,
      MeterRegistry meterRegistry,
      SystemSettings settings) {
    this.aiModelService = aiModelService;
    this.tx = tx;
    this.jobRepo = jobRepo;
    this.regionRepo = regionRepo;
    this.studyRepo = studyRepo;
    this.modelVersionService = modelVersionService;
    this.inferenceClient = inferenceClient;
    this.objectMapper = objectMapper;
    this.meterRegistry = meterRegistry;
    this.settings = settings;
  }

  /**
   * Trigger inference for a study (T3-04).
   * Requires the study to be IN_REVIEW and an APPROVED model to exist (T3-01 decision captured here).
   */
  @Transactional
  public AnalysisJobDto triggerAnalysis(UUID studyId, UUID requestedBy, List<String> requestedModels) {
    Study study = studyRepo.findById(studyId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Study not found"));

    // PENDING_REVIEW = earlier AI results exist; re-running (e.g. with other models) is allowed.
    if (study.getStatus() != StudyStatus.IN_REVIEW
        && study.getStatus() != StudyStatus.RECEIVED
        && study.getStatus() != StudyStatus.ASSIGNED
        && study.getStatus() != StudyStatus.PENDING_REVIEW) {
      throw new ResponseStatusException(HttpStatus.CONFLICT,
          "Analysis cannot be triggered in status: " + study.getStatus());
    }

    // Refuses switched-off / unknown models before anything changes.
    List<String> models = aiModelService.resolveRunnable(requestedModels);

    // Auto-advance to IN_REVIEW so the radiologist can see the results
    if (study.getStatus() != StudyStatus.IN_REVIEW) {
      study.setStatus(StudyStatus.IN_REVIEW);
      studyRepo.save(study);
    }

    ModelVersion model = modelVersionService.requireApproved();

    AnalysisJob job = new AnalysisJob();
    job.setStudy(study);
    job.setModelVersion(model);
    job.setRequestedBy(requestedBy);
    job.setRequestedModelList(models);
    job = jobRepo.save(job);

    study.setStatus(StudyStatus.ANALYSIS_PENDING);
    studyRepo.save(study);

    submitToInference(job);
    return AnalysisJobDto.from(jobRepo.save(job));
  }

  @Transactional(readOnly = true)
  public AnalysisJobDto getLatestJob(UUID studyId) {
    return jobRepo.findTopByStudyIdOrderByRequestedAtDesc(studyId)
        .map(AnalysisJobDto::from)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "No analysis job found for study"));
  }

  /** Regions of a job, only if the job belongs to the study named in the URL (otherwise any job id would be readable). */
  @Transactional(readOnly = true)
  public List<SuggestedRegionDto> getRegions(UUID studyId, UUID jobId) {
    boolean belongs = jobRepo.findById(jobId).map(j -> j.getStudy().getId().equals(studyId)).orElse(false);
    if (!belongs) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Analysis job not found");
    }
    return getRegions(jobId);
  }

  @Transactional(readOnly = true)
  public List<SuggestedRegionDto> getRegions(UUID jobId) {
    if (!jobRepo.existsById(jobId)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Analysis job not found");
    }
    return regionRepo.findByJobIdOrderByCreatedAtAsc(jobId)
        .stream().map(SuggestedRegionDto::from).toList();
  }

  /**
   * Scheduled poller: checks QUEUED/RUNNING jobs every 10 seconds (T3-04 async completion).
   * Also handles FAILED_RETRYABLE jobs with up to MAX_ATTEMPTS retries (T3-05).
   */
  @Scheduled(fixedDelay = 10_000)
  public void pollPendingJobs() {
    List<UUID> pending = tx.execute(status -> jobRepo.findByStatusIn(
            List.of(AnalysisJobStatus.QUEUED, AnalysisJobStatus.RUNNING))
        .stream().map(AnalysisJob::getId).toList());

    // Each job in its own transaction: a failure (e.g. results that cannot be saved)
    // rolls back that job only, instead of the whole cycle — previously one such job
    // silently re-failed every 10 s until the timeout and blocked every other job's update.
    for (UUID jobId : pending == null ? List.<UUID>of() : pending) {
      try {
        tx.executeWithoutResult(status -> jobRepo.findById(jobId).ifPresent(this::pollOne));
        saveFailures.remove(jobId);
      } catch (InferenceUnavailableException ex) {
        log.warn("Cannot poll job {} — inference unreachable: {}", jobId, ex.getMessage());
      } catch (RuntimeException ex) {
        // One bad job must never stop the others from being polled.
        log.error("Unexpected error polling analysis job {}: {}", jobId, ex.toString());
        recordFailure(jobId, ex);
      }
    }

    tx.executeWithoutResult(status -> retryFailedJobs());
  }

  private void pollOne(AnalysisJob job) {
    if (job.getInferenceJobId() == null) {
      return;
    }
    Optional<InferJobResult> result;
    try {
      result = inferenceClient.pollJob(job.getInferenceJobId());
    } catch (InferenceUnavailableException ex) {
      if (isPastDeadline(job)) {
        failPermanently(job, timeoutMessage());
        return;
      }
      throw ex;
    }
    if (result.isEmpty() || result.get().status() == null) {
      markLost(job);
      return;
    }
    // A finished result is accepted even after the deadline: only a job that is
    // still queued or running when time is up gets stopped.
    String status = result.get().status();
    boolean finished = "DONE".equals(status) || status.startsWith("FAILED");
    if (!finished && isPastDeadline(job)) {
      failPermanently(job, timeoutMessage());
      return;
    }
    handlePollResult(job, result.get());
  }

  private boolean isPastDeadline(AnalysisJob job) {
    return job.getRequestedAt() != null && job.getRequestedAt().isBefore(Instant.now().minus(jobTimeout()));
  }

  private String timeoutMessage() {
    return "Analysis did not finish within " + jobTimeout().toMinutes()
        + " minutes and was stopped. It can be started again from the viewer.";
  }

  /**
   * A job whose result keeps failing to save is failed visibly after a few cycles,
   * with the reason, instead of looping silently until the timeout.
   */
  private void recordFailure(UUID jobId, RuntimeException ex) {
    int failures = saveFailures.merge(jobId, 1, Integer::sum);
    if (failures < MAX_SAVE_FAILURES) {
      return;
    }
    saveFailures.remove(jobId);
    String reason = ex.getMessage() == null ? ex.getClass().getSimpleName() : ex.getMessage();
    try {
      tx.executeWithoutResult(status -> jobRepo.findById(jobId).ifPresent(job -> failPermanently(job,
          "The AI results could not be saved (" + truncate(reason, 300) + "). Please report this to IT.")));
    } catch (RuntimeException inner) {
      log.error("Could not mark analysis job {} as failed: {}", jobId, inner.toString());
    }
  }

  private static String truncate(String s, int max) {
    return s.length() > max ? s.substring(0, max) + "…" : s;
  }

  /**
   * The inference service keeps jobs in memory, so a restart forgets them (poll → 404).
   * Mark the job retryable so {@link #retryFailedJobs()} resubmits it, within MAX_ATTEMPTS.
   */
  private void markLost(AnalysisJob job) {
    log.warn("Inference service no longer knows job {} (restarted?) — will resubmit", job.getId());
    job.setStatus(AnalysisJobStatus.FAILED_RETRYABLE);
    job.setErrorMessage("The AI service restarted during the analysis; it is being resubmitted.");
    job.setCompletedAt(Instant.now());
    job.setNextRetryAt(backoffAt(job.getAttemptCount()));
    jobRepo.save(job);
  }

  private void failPermanently(AnalysisJob job, String message) {
    log.warn("Analysis job {} failed permanently: {}", job.getId(), message);
    job.setStatus(AnalysisJobStatus.FAILED);
    job.setErrorMessage(message);
    job.setCompletedAt(Instant.now());
    job.getStudy().setStatus(StudyStatus.IN_REVIEW);
    studyRepo.save(job.getStudy());
    jobRepo.save(job);
  }

  private Instant backoffAt(short completedAttempts) {
    long delaySec = Math.min(30L * (1L << Math.max(completedAttempts - 1, 0)), 300L);
    return Instant.now().plusSeconds(delaySec);
  }

  private void retryFailedJobs() {
    List<AnalysisJob> retryable = jobRepo.findRetryableNow(
        List.of(AnalysisJobStatus.FAILED_RETRYABLE), MAX_ATTEMPTS, Instant.now());

    for (AnalysisJob job : retryable) {
      log.info("Retrying analysis job {} (attempt {})", job.getId(), job.getAttemptCount() + 1);
      submitToInference(job);
      jobRepo.save(job);
    }

    // Finalize jobs that exhausted all retries but were never moved to FAILED
    List<AnalysisJob> exhausted = jobRepo.findByStatusInAndAttemptCountGreaterThanEqual(
        List.of(AnalysisJobStatus.FAILED_RETRYABLE), MAX_ATTEMPTS);
    for (AnalysisJob job : exhausted) {
      log.warn("Analysis job {} exhausted retries — marking FAILED", job.getId());
      job.setStatus(AnalysisJobStatus.FAILED);
      job.setCompletedAt(Instant.now());
      job.getStudy().setStatus(StudyStatus.IN_REVIEW);
      studyRepo.save(job.getStudy());
      jobRepo.save(job);
    }
  }

  private void handlePollResult(AnalysisJob job, InferJobResult result) {
    switch (result.status()) {
      case "DONE" -> {
        persistRegions(job, result);
        job.setStatus(AnalysisJobStatus.DONE);
        job.setCompletedAt(Instant.now());
        job.getStudy().setStatus(StudyStatus.PENDING_REVIEW);
        studyRepo.save(job.getStudy());
        log.info("Analysis job {} completed with {} regions", job.getId(),
            result.suggestedRegions() == null ? 0 : result.suggestedRegions().size());
      }
      case "FAILED_RETRYABLE" -> {
        job.setStatus(AnalysisJobStatus.FAILED_RETRYABLE);
        job.setErrorMessage(result.errorMessage());
        job.setCompletedAt(Instant.now());
        job.setNextRetryAt(backoffAt(job.getAttemptCount()));
      }
      case "FAILED" -> {
        job.setStatus(AnalysisJobStatus.FAILED);
        job.setErrorMessage(result.errorMessage());
        job.setCompletedAt(Instant.now());
        job.getStudy().setStatus(StudyStatus.IN_REVIEW);
        studyRepo.save(job.getStudy());
        log.warn("Analysis job {} permanently failed: {}", job.getId(), result.errorMessage());
      }
      case "RUNNING" -> job.setStatus(AnalysisJobStatus.RUNNING);
      default -> { /* QUEUED — no state change needed */ }
    }
    jobRepo.save(job);
  }

  private void submitToInference(AnalysisJob job) {
    // Re-check the switches on every (re)submission: a model switched off by an
    // administrator after the job was requested must not run on retry.
    List<String> models = job.getRequestedModelList().isEmpty()
        ? aiModelService.enabledIds()                       // jobs created before V12
        : aiModelService.stillEnabled(job.getRequestedModelList());
    if (models.isEmpty()) {
      failPermanently(job, "Every AI model chosen for this analysis has been switched off "
          + "by an administrator.");
      return;
    }

    job.setAttemptCount((short) (job.getAttemptCount() + 1));
    Timer inferTimer = Timer.builder("mri_analysis_inference_seconds")
        .description("Time to submit an analysis job to the MONAI inference service")
        .publishPercentileHistogram()
        .register(meterRegistry);
    Timer.Sample sample = Timer.start(meterRegistry);
    try {
      InferRequest req = new InferRequest(
          job.getStudy().getOrthancId(),
          job.getModelVersion().getName(),
          job.getModelVersion().getVersion(),
          job.getId().toString(),
          models);

      InferJobResult result = inferenceClient.submitJob(req);
      sample.stop(inferTimer);
      job.setInferenceJobId(result.jobId());
      job.setStatus(AnalysisJobStatus.QUEUED);
      job.setNextRetryAt(null);
    } catch (InferenceUnavailableException ex) {
      // T3-11: inference outage — mark as retryable if attempts remain, otherwise fail
      sample.stop(inferTimer);
      log.warn("Inference unavailable for job {}: {}", job.getId(), ex.getMessage());
      if (job.getAttemptCount() >= MAX_ATTEMPTS) {
        job.setStatus(AnalysisJobStatus.FAILED);
        job.setErrorMessage("Inference service unavailable after " + MAX_ATTEMPTS + " attempts: " + ex.getMessage());
        job.setCompletedAt(Instant.now());
        job.getStudy().setStatus(StudyStatus.IN_REVIEW);
        studyRepo.save(job.getStudy());
      } else {
        job.setStatus(AnalysisJobStatus.FAILED_RETRYABLE);
        job.setErrorMessage("Inference service unavailable: " + ex.getMessage());
        job.setNextRetryAt(backoffAt(job.getAttemptCount()));
      }
    }
  }

  private void persistRegions(AnalysisJob job, InferJobResult result) {
    if (result.suggestedRegions() == null) return;
    for (InferRegion r : result.suggestedRegions()) {
      SuggestedRegion region = new SuggestedRegion();
      region.setJob(job);
      region.setLabel(r.label());
      region.setConfidence(r.confidence());
      region.setGeometry(serializeGeometry(r.geometry()));
      regionRepo.save(region);
    }
  }

  private String serializeGeometry(Object geometry) {
    try {
      return objectMapper.writeValueAsString(geometry);
    } catch (JsonProcessingException ex) {
      log.warn("Could not serialize geometry: {}", ex.getMessage());
      return "{}";
    }
  }

  private Duration jobTimeout() {
    return settings.duration(SettingKey.INFERENCE_JOB_TIMEOUT_MINUTES);
  }
}
