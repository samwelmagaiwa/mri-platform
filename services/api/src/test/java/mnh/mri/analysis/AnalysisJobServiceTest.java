package mnh.mri.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyShort;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.aimodel.AiModelService;
import mnh.mri.analysis.entity.AnalysisJob;
import mnh.mri.analysis.entity.AnalysisJobStatus;
import mnh.mri.analysis.repository.AnalysisJobRepository;
import mnh.mri.analysis.repository.SuggestedRegionRepository;
import mnh.mri.integration.inference.InferenceClient;
import mnh.mri.integration.inference.dto.InferJobResult;
import mnh.mri.model.ModelVersionService;
import mnh.mri.model.entity.ModelVersion;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionOperations;

class AnalysisJobServiceTest {

  private AnalysisJobRepository jobRepo;
  private StudyRepository studyRepo;
  private InferenceClient inferenceClient;
  private AiModelService aiModelService;
  private AnalysisJobService service;

  @BeforeEach
  void setUp() {
    jobRepo = mock(AnalysisJobRepository.class);
    studyRepo = mock(StudyRepository.class);
    inferenceClient = mock(InferenceClient.class);
    aiModelService = mock(AiModelService.class);
    service = new AnalysisJobService(jobRepo, mock(SuggestedRegionRepository.class), studyRepo,
        mock(ModelVersionService.class), inferenceClient, new ObjectMapper(), aiModelService,
        TransactionOperations.withoutTransaction(), new SimpleMeterRegistry(), mnh.mri.settings.SystemSettings.defaults());
    when(jobRepo.findByStatusInAndAttemptCountLessThan(anyList(), anyShort())).thenReturn(List.of());
    when(jobRepo.findByStatusInAndAttemptCountGreaterThanEqual(anyList(), anyShort()))
        .thenReturn(List.of());
    when(jobRepo.save(any())).thenAnswer(inv -> inv.getArgument(0));
  }

  /** The poller lists pending jobs, then re-reads each one in its own transaction. */
  private void pending(AnalysisJob... jobs) {
    when(jobRepo.findByStatusIn(anyList())).thenReturn(List.of(jobs));
    for (AnalysisJob j : jobs) {
      when(jobRepo.findById(j.getId())).thenReturn(Optional.of(j));
    }
  }

  private static AnalysisJob runningJob(String inferenceId, Instant requestedAt) {
    Study study = new Study();
    study.setOrthancId("orthanc-1");
    study.setStatus(StudyStatus.ANALYSIS_PENDING);
    ModelVersion model = new ModelVersion();
    model.setName("mnh-ai-router");
    model.setVersion("2.0.0");
    AnalysisJob job = new AnalysisJob();
    job.setId(UUID.randomUUID());
    job.setStudy(study);
    job.setModelVersion(model);
    job.setInferenceJobId(inferenceId);
    job.setStatus(AnalysisJobStatus.RUNNING);
    job.setAttemptCount((short) 1);
    job.setRequestedAt(requestedAt);
    return job;
  }

  @Test
  void jobForgottenByRestartedInferenceIsMarkedForResubmission() {
    AnalysisJob job = runningJob("inf-1", Instant.now());
    pending(job);
    when(inferenceClient.pollJob("inf-1")).thenReturn(Optional.empty());

    service.pollPendingJobs();

    assertThat(job.getStatus()).isEqualTo(AnalysisJobStatus.FAILED_RETRYABLE);
    assertThat(job.getErrorMessage()).contains("restarted");
  }

  @Test
  void pollResultWithoutStatusIsTreatedAsLost() {
    AnalysisJob job = runningJob("inf-1", Instant.now());
    pending(job);
    when(inferenceClient.pollJob("inf-1")).thenReturn(Optional.of(
        new InferJobResult(null, null, null, null, null, null, null, null, null)));

    service.pollPendingJobs();

    assertThat(job.getStatus()).isEqualTo(AnalysisJobStatus.FAILED_RETRYABLE);
  }

  @Test
  void jobStillRunningPastTimeoutIsFailedAndStudyReleased() {
    AnalysisJob job = runningJob("inf-1", Instant.now().minus(Duration.ofHours(7)));
    pending(job);
    when(inferenceClient.pollJob("inf-1")).thenReturn(Optional.of(
        new InferJobResult("inf-1", "RUNNING", null, null, null, null, null, null, null)));

    service.pollPendingJobs();

    assertThat(job.getStatus()).isEqualTo(AnalysisJobStatus.FAILED);
    assertThat(job.getStudy().getStatus()).isEqualTo(StudyStatus.IN_REVIEW);
  }

  @Test
  void finishedResultIsAcceptedEvenAfterTheDeadline() {
    AnalysisJob job = runningJob("inf-1", Instant.now().minus(Duration.ofHours(7)));
    pending(job);
    when(inferenceClient.pollJob("inf-1")).thenReturn(Optional.of(
        new InferJobResult("inf-1", "DONE", null, null, null, null, null, List.of(), null)));

    service.pollPendingJobs();

    assertThat(job.getStatus()).isEqualTo(AnalysisJobStatus.DONE);
    assertThat(job.getStudy().getStatus()).isEqualTo(StudyStatus.PENDING_REVIEW);
  }

  @Test
  void resultThatKeepsFailingToSaveFailsVisiblyAfterThreeCycles() {
    AnalysisJob job = runningJob("inf-1", Instant.now());
    pending(job);
    when(inferenceClient.pollJob("inf-1")).thenThrow(new IllegalStateException("column is jsonb"));

    service.pollPendingJobs();
    service.pollPendingJobs();
    assertThat(job.getStatus()).isEqualTo(AnalysisJobStatus.RUNNING);

    service.pollPendingJobs();
    assertThat(job.getStatus()).isEqualTo(AnalysisJobStatus.FAILED);
    assertThat(job.getErrorMessage()).contains("could not be saved").contains("jsonb");
  }

  @Test
  void triggerRefusesSwitchedOffModelBeforeCreatingAJob() {
    AnalysisJob template = runningJob("x", Instant.now());
    Study study = template.getStudy();
    study.setStatus(StudyStatus.IN_REVIEW);
    UUID studyId = UUID.randomUUID();
    when(studyRepo.findById(studyId)).thenReturn(Optional.of(study));
    when(aiModelService.resolveRunnable(List.of("abdominal-organ-volumetry")))
        .thenThrow(new org.springframework.web.server.ResponseStatusException(
            org.springframework.http.HttpStatus.CONFLICT, "Switched off by an administrator"));

    org.assertj.core.api.Assertions.assertThatThrownBy(() ->
            service.triggerAnalysis(studyId, UUID.randomUUID(), List.of("abdominal-organ-volumetry")))
        .hasMessageContaining("Switched off");
    verify(jobRepo, never()).save(any());
    verify(inferenceClient, never()).submitJob(any());
    assertThat(study.getStatus()).isEqualTo(StudyStatus.IN_REVIEW);
  }

  @Test
  void retryDropsModelsSwitchedOffSinceTheRequest() {
    AnalysisJob job = runningJob(null, Instant.now());
    job.setStatus(AnalysisJobStatus.FAILED_RETRYABLE);
    job.setRequestedModelList(List.of("lung-nodule-detection", "abdominal-organ-volumetry"));
    pending();
    when(jobRepo.findByStatusInAndAttemptCountLessThan(anyList(), anyShort())).thenReturn(List.of(job));
    when(aiModelService.stillEnabled(job.getRequestedModelList()))
        .thenReturn(List.of("lung-nodule-detection"));
    when(inferenceClient.submitJob(any())).thenReturn(
        new InferJobResult("inf-2", "QUEUED", null, null, null, null, null, null, null));

    service.pollPendingJobs();

    var captor = org.mockito.ArgumentCaptor.forClass(
        mnh.mri.integration.inference.dto.InferRequest.class);
    verify(inferenceClient).submitJob(captor.capture());
    assertThat(captor.getValue().models()).containsExactly("lung-nodule-detection");
  }

  @Test
  void retryFailsWhenEveryChosenModelWasSwitchedOff() {
    AnalysisJob job = runningJob(null, Instant.now());
    job.setStatus(AnalysisJobStatus.FAILED_RETRYABLE);
    job.setRequestedModelList(List.of("abdominal-organ-volumetry"));
    pending();
    when(jobRepo.findByStatusInAndAttemptCountLessThan(anyList(), anyShort())).thenReturn(List.of(job));
    when(aiModelService.stillEnabled(any())).thenReturn(List.of());

    service.pollPendingJobs();

    assertThat(job.getStatus()).isEqualTo(AnalysisJobStatus.FAILED);
    assertThat(job.getErrorMessage()).contains("switched off");
    verify(inferenceClient, never()).submitJob(any());
  }

  @Test
  void unexpectedErrorOnOneJobDoesNotStopTheOthers() {
    AnalysisJob broken = runningJob("inf-broken", Instant.now());
    AnalysisJob fine = runningJob("inf-ok", Instant.now());
    pending(broken, fine);
    when(inferenceClient.pollJob("inf-broken")).thenThrow(new IllegalArgumentException("boom"));
    when(inferenceClient.pollJob("inf-ok")).thenReturn(Optional.of(
        new InferJobResult("inf-ok", "RUNNING", null, null, null, null, null, null, null)));

    service.pollPendingJobs();

    verify(inferenceClient).pollJob("inf-ok");
    assertThat(fine.getStatus()).isEqualTo(AnalysisJobStatus.RUNNING);
  }
}
