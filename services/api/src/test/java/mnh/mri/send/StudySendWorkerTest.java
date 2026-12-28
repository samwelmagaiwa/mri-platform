package mnh.mri.send;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.study.entity.Study;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class StudySendWorkerTest {

  private final StudySendJobRepository jobs = mock(StudySendJobRepository.class);
  private final OrthancClient orthanc = mock(OrthancClient.class);
  private final StudySendWorker worker = new StudySendWorker(jobs, orthanc);
  private final UUID jobId = UUID.randomUUID();
  private final StudySendJob job = new StudySendJob();
  private final List<StudySendJob.Status> saved = new ArrayList<>();

  @BeforeEach
  void queueAJob() {
    Study study = new Study();
    study.setOrthancId("orthanc-1");
    job.setId(jobId);
    job.setStudy(study);
    job.setNodeName("CLV");
    when(jobs.findWithStudyById(jobId)).thenReturn(Optional.of(job));
    when(jobs.save(any())).thenAnswer(call -> {
      saved.add(job.getStatus());
      return call.getArgument(0);
    });
  }

  @AfterEach
  void stop() {
    worker.shutdown();
  }

  @Test
  void aSendGoesThroughInProgressToDone() {
    worker.run(jobId);

    verify(orthanc).sendStudyToModality("orthanc-1", "CLV");
    assertThat(saved).containsExactly(StudySendJob.Status.IN_PROGRESS, StudySendJob.Status.DONE);
    assertThat(job.getCompletedAt()).isNotNull();
    assertThat(job.getErrorMessage()).isNull();
  }

  @Test
  void aRefusedSendEndsAsFailedWithTheReason() {
    doThrow(new RuntimeException("association rejected")).when(orthanc).sendStudyToModality("orthanc-1", "CLV");

    worker.run(jobId);

    assertThat(saved).containsExactly(StudySendJob.Status.IN_PROGRESS, StudySendJob.Status.FAILED);
    assertThat(job.getErrorMessage()).isEqualTo("association rejected");
    assertThat(job.getCompletedAt()).isNotNull();
  }

  @Test
  void aStudyDeletedWhileWaitingIsNotSent() {
    job.getStudy().setDeletedAt(Instant.now());

    worker.run(jobId);

    verifyNoInteractions(orthanc);
    assertThat(saved).containsExactly(StudySendJob.Status.FAILED);
  }

  @Test
  void aFinishedJobIsNotSentAgain() {
    job.setStatus(StudySendJob.Status.DONE);

    worker.run(jobId);

    verifyNoInteractions(orthanc);
    verify(jobs, never()).save(any());
  }

  @Test
  void submittedJobsRunOnTheSendersOwnThreads() throws Exception {
    var sender = new java.util.concurrent.CompletableFuture<String>();
    doAnswer(call -> sender.complete(Thread.currentThread().getName()))
        .when(orthanc).sendStudyToModality("orthanc-1", "CLV");

    worker.submit(jobId);

    assertThat(sender.get(5, java.util.concurrent.TimeUnit.SECONDS)).startsWith("c-store-");
  }

  @Test
  void jobsLeftOpenByARestartEndAsFailed() {
    Instant startedBy = Instant.now();
    when(jobs.findByStatusInAndCreatedAtBefore(
            argThat(open -> open.containsAll(List.of(StudySendJob.Status.PENDING, StudySendJob.Status.IN_PROGRESS))),
            argThat(cutoff -> !cutoff.isAfter(startedBy))))
        .thenReturn(List.of(job));

    worker.failInterruptedSends();

    verifyNoInteractions(orthanc);
    assertThat(saved).containsExactly(StudySendJob.Status.FAILED);
    assertThat(job.getCompletedAt()).isNotNull();
  }
}
