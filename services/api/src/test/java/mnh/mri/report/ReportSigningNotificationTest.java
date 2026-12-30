package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.notification.NotificationPreferenceRepository;
import mnh.mri.notification.NotificationService;
import mnh.mri.report.entity.Report;
import mnh.mri.report.repository.AddendumRepository;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Configuration;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;

/**
 * Signing behind real {@code @Transactional} and {@code @Async} proxies. The report's entities belong to the
 * request's Hibernate session, which is not thread safe, so only the signing thread may read them; and nothing is
 * e-mailed about a signature that is not committed.
 */
class ReportSigningNotificationTest {

  @Configuration
  @EnableAsync
  @EnableTransactionManagement
  static class Proxies {}

  private final CountDownLatch mailSent = new CountDownLatch(1);
  private final AtomicReference<SimpleMailMessage> mail = new AtomicReference<>();
  private final Set<Thread> entityReaders = ConcurrentHashMap.newKeySet();
  private final JavaMailSender mailSender = mock(JavaMailSender.class);
  private final UUID studyId = UUID.randomUUID();
  private final UUID authorId = UUID.randomUUID();
  private final RecordingTransactions transactions = new RecordingTransactions();
  private AnnotationConfigApplicationContext ctx;
  private ReportService service;

  /** Commits slowly enough for an e-mail that did not wait for the commit to overtake it. */
  private class RecordingTransactions extends AbstractPlatformTransactionManager {
    volatile boolean failCommit;
    volatile boolean mailLeftBeforeCommit;

    @Override
    protected Object doGetTransaction() {
      return new Object();
    }

    @Override
    protected void doBegin(Object transaction, TransactionDefinition definition) {}

    @Override
    protected void doCommit(DefaultTransactionStatus status) {
      try {
        mailLeftBeforeCommit = mailSent.await(500, TimeUnit.MILLISECONDS);
      } catch (InterruptedException e) {
        throw new IllegalStateException(e);
      }
      if (failCommit) throw new TransactionSystemException("commit failed");
    }

    @Override
    protected void doRollback(DefaultTransactionStatus status) {}
  }

  @BeforeEach
  void start() {
    ReportRepository reports = mock(ReportRepository.class);
    UserRepository users = mock(UserRepository.class);
    Report report = draftReport();
    when(reports.findByStudyId(studyId)).thenReturn(Optional.of(report));
    when(reports.save(any())).thenAnswer(call -> call.getArgument(0));
    User recipient = new User();
    recipient.setId(UUID.randomUUID());
    recipient.setEmail("reader@example.test");
    when(users.findAll()).thenReturn(List.of(recipient));
    User signer = new User();
    signer.setUsername("dr.reader");
    when(users.findById(authorId)).thenReturn(Optional.of(signer));
    doAnswer(call -> {
      mail.set(call.getArgument(0));
      mailSent.countDown();
      return null;
    }).when(mailSender).send(any(SimpleMailMessage.class));

    ctx = new AnnotationConfigApplicationContext();
    // Added as ready-made singletons: only the classes under test get Spring proxies, not the mocks.
    var beans = ctx.getBeanFactory();
    beans.registerSingleton("transactionManager", transactions);
    beans.registerSingleton("reports", reports);
    beans.registerSingleton("addenda", mock(AddendumRepository.class));
    beans.registerSingleton("studies", mock(StudyRepository.class));
    beans.registerSingleton("users", users);
    beans.registerSingleton("audit", mock(AuditService.class));
    beans.registerSingleton("dicomSr", mock(DicomSrService.class));
    beans.registerSingleton("mailSender", mailSender);
    beans.registerSingleton("locks", mock(mnh.mri.report.lock.ReportLockService.class));
    beans.registerSingleton("preferences", mock(NotificationPreferenceRepository.class));
    ctx.register(Proxies.class, ReportService.class, NotificationService.class);
    ctx.refresh();
    service = ctx.getBean(ReportService.class);
  }

  @AfterEach
  void stop() {
    ctx.close();
  }

  @Test
  void onlyTheSigningThreadReadsTheReportEntities() throws Exception {
    service.signReport(studyId, authorId, null);

    assertThat(mailSent.await(5, TimeUnit.SECONDS)).isTrue();
    assertThat(entityReaders).containsExactly(Thread.currentThread());
    assertThat(mail.get().getSubject()).isEqualTo("Report Signed — TEST PATIENT");
    assertThat(mail.get().getText())
        .contains("Patient: TEST PATIENT", "Radiologist: dr.reader", "/studies/" + studyId + "/report/pdf");
  }

  @Test
  void theEmailLeavesOnlyAfterTheSignatureIsCommitted() throws Exception {
    service.signReport(studyId, authorId, null);

    assertThat(transactions.mailLeftBeforeCommit).isFalse();
    assertThat(mailSent.await(5, TimeUnit.SECONDS)).isTrue();
  }

  @Test
  void noEmailWhenTheSignatureIsNotCommitted() {
    transactions.failCommit = true;

    assertThatThrownBy(() -> service.signReport(studyId, authorId, null))
        .isInstanceOf(TransactionSystemException.class);
    verify(mailSender, after(500).never()).send(any(SimpleMailMessage.class));
  }

  @Test
  void theSrNamesWhoeverSignedNotWhoeverWroteTheDraft() {
    UUID signerId = UUID.randomUUID();
    User signer = new User();
    signer.setUsername("dr.signer");
    when(ctx.getBean(UserRepository.class).findById(signerId)).thenReturn(Optional.of(signer));

    service.signReport(studyId, signerId, null);

    verify(ctx.getBean(DicomSrService.class)).createForReport(any(), any(), eq("dr.signer"));
  }

  /** A draft whose entities note every thread that reads them, as a lazy proxy would be initialised by it. */
  private Report draftReport() {
    Study study = new Study() {
      @Override
      public UUID getId() {
        entityReaders.add(Thread.currentThread());
        return super.getId();
      }

      @Override
      public String getPatientName() {
        entityReaders.add(Thread.currentThread());
        return super.getPatientName();
      }
    };
    study.setId(studyId);
    study.setPatientName("TEST PATIENT");
    User author = new User() {
      @Override
      public String getUsername() {
        entityReaders.add(Thread.currentThread());
        return super.getUsername();
      }
    };
    author.setId(authorId);
    author.setUsername("dr.reader");
    Report report = new Report() {
      @Override
      public Study getStudy() {
        entityReaders.add(Thread.currentThread());
        return super.getStudy();
      }

      @Override
      public User getAuthor() {
        entityReaders.add(Thread.currentThread());
        return super.getAuthor();
      }
    };
    report.setId(UUID.randomUUID());
    report.setStudy(study);
    report.setAuthor(author);
    report.setContent("Findings");
    return report;
  }
}
