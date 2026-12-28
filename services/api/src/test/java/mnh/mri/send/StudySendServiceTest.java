package mnh.mri.send;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockingDetails;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.Arrays;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.dicomnode.DicomNodeService;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.web.server.ResponseStatusException;

/** The service behind its real Spring proxies, so background and commit timing behave as in production. */
class StudySendServiceTest {

  @Configuration
  @EnableAsync
  @EnableTransactionManagement
  static class Proxies {}

  static class RecordingTransactions extends AbstractPlatformTransactionManager {
    final AtomicBoolean committed = new AtomicBoolean();
    boolean failCommit;

    @Override
    protected Object doGetTransaction() {
      return new Object();
    }

    @Override
    protected void doBegin(Object transaction, TransactionDefinition definition) {
      committed.set(false);
    }

    @Override
    protected void doCommit(DefaultTransactionStatus status) {
      if (failCommit) throw new TransactionSystemException("commit failed");
      committed.set(true);
    }

    @Override
    protected void doRollback(DefaultTransactionStatus status) {}
  }

  private final StudySendJobRepository jobs = mock(StudySendJobRepository.class);
  private final StudyRepository studies = mock(StudyRepository.class);
  private final DicomNodeService nodes = mock(DicomNodeService.class);
  private final OrthancClient orthanc = mock(OrthancClient.class);
  private final AuditService audit = mock(AuditService.class);
  private final RecordingTransactions transactions = new RecordingTransactions();
  private final UUID studyId = UUID.randomUUID();
  private final UUID me = UUID.randomUUID();
  private final Study study = new Study();
  private AnnotationConfigApplicationContext ctx;
  private StudySendService service;

  @BeforeEach
  void start() {
    study.setOrthancId("orthanc-1");
    when(studies.findById(studyId)).thenReturn(Optional.of(study));
    AtomicReference<StudySendJob> stored = new AtomicReference<>();
    when(jobs.save(any())).thenAnswer(call -> {
      StudySendJob job = call.getArgument(0);
      if (job.getId() == null) job.setId(UUID.randomUUID());
      stored.set(job);
      return job;
    });
    when(jobs.findWithStudyById(any())).thenAnswer(call -> Optional.ofNullable(stored.get()));

    ctx = new AnnotationConfigApplicationContext();
    // Added as ready-made singletons: only the classes under test get Spring proxies, not the mocks.
    var beans = ctx.getBeanFactory();
    beans.registerSingleton("transactionManager", transactions);
    beans.registerSingleton("jobs", jobs);
    beans.registerSingleton("studies", studies);
    beans.registerSingleton("users", mock(UserRepository.class));
    beans.registerSingleton("nodes", nodes);
    beans.registerSingleton("orthanc", orthanc);
    beans.registerSingleton("audit", audit);
    ctx.register(Proxies.class, StudySendService.class, StudySendWorker.class);
    ctx.refresh();
    service = ctx.getBean(StudySendService.class);
  }

  @AfterEach
  void stop() {
    ctx.close();
  }

  @Test
  void theSendRunsInTheBackgroundAfterTheJobIsCommitted() throws Exception {
    CountDownLatch pacsAnswers = new CountDownLatch(1);
    CountDownLatch sendStarted = new CountDownLatch(1);
    AtomicReference<Thread> sender = new AtomicReference<>();
    AtomicBoolean committedWhenSent = new AtomicBoolean();
    doAnswer(call -> {
      sender.set(Thread.currentThread());
      committedWhenSent.set(transactions.committed.get());
      sendStarted.countDown();
      pacsAnswers.await(2, TimeUnit.SECONDS);
      return null;
    }).when(orthanc).sendStudyToModality("orthanc-1", "CLV");

    StudySendJob queued = service.enqueue(studyId, "CLV", me);
    StudySendJob.Status answered = queued.getStatus();
    boolean started = sendStarted.await(5, TimeUnit.SECONDS);
    pacsAnswers.countDown();

    assertThat(started).isTrue();
    assertThat(sender.get()).isNotEqualTo(Thread.currentThread());
    assertThat(committedWhenSent).isTrue();
    assertThat(answered).isNotIn(StudySendJob.Status.DONE, StudySendJob.Status.FAILED);
  }

  @Test
  void nothingIsSentWhenTheJobIsNotCommitted() {
    transactions.failCommit = true;

    assertThatThrownBy(() -> service.enqueue(studyId, "CLV", me))
        .isInstanceOf(TransactionSystemException.class);
    verify(orthanc, after(500).never()).sendStudyToModality(any(), any());
  }

  @Test
  void aDeletedStudyIsNotFoundAndQueuesNothing() {
    study.setDeletedAt(Instant.now());

    assertThatThrownBy(() -> service.enqueue(studyId, "CLV", me))
        .isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    verify(jobs, never()).save(any());
    verifyNoInteractions(orthanc, audit);
  }

  @Test
  void theAuditEntryNamesTheDestination() {
    service.enqueue(studyId, "CLV", me);

    assertThat(mockingDetails(audit).getInvocations())
        .singleElement()
        .satisfies(call -> assertThat(Arrays.toString(call.getArguments()))
            .contains("STUDY_SEND_QUEUED", studyId.toString(), "CLV"));
  }

  @Test
  void aRefusedTargetQueuesAndSendsNothing() {
    doThrow(new ResponseStatusException(HttpStatus.NOT_FOUND, "DICOM node not found"))
        .when(nodes).requireSendDestination("../tools/reset");

    assertThatThrownBy(() -> service.enqueue(studyId, "../tools/reset", me))
        .isInstanceOf(ResponseStatusException.class);
    verifyNoInteractions(jobs, orthanc, audit);
  }
}
