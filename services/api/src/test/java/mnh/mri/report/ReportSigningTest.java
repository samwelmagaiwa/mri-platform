package mnh.mri.report;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.Role;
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
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;

/** What signing a report sends out of the platform: the PACS copy, and no e-mail. */
class ReportSigningTest {

  @Configuration
  @EnableTransactionManagement
  static class Transactions {}

  /** Stores nothing, but runs whatever waits for the commit, as the real manager would. */
  private static final class NoDatabaseTransactions extends AbstractPlatformTransactionManager {
    @Override
    protected Object doGetTransaction() {
      return new Object();
    }

    @Override
    protected void doBegin(Object transaction, TransactionDefinition definition) {}

    @Override
    protected void doCommit(DefaultTransactionStatus status) {}

    @Override
    protected void doRollback(DefaultTransactionStatus status) {}
  }

  private final JavaMailSender mailSender = mock(JavaMailSender.class);
  private final UserRepository users = mock(UserRepository.class);
  private final DicomSrService dicomSr = mock(DicomSrService.class);
  private final UUID studyId = UUID.randomUUID();
  private final UUID authorId = UUID.randomUUID();
  private AnnotationConfigApplicationContext ctx;
  private ReportService service;

  @BeforeEach
  void start() {
    ReportRepository reports = mock(ReportRepository.class);
    when(reports.findByStudyId(studyId)).thenReturn(Optional.of(draftReport()));
    when(reports.save(any())).thenAnswer(call -> call.getArgument(0));
    User admin = user("dr.reader");
    admin.setEmail("reader@example.test");
    admin.getRoles().add(new Role("ADMIN"));
    admin.getRoles().add(new Role("RADIOLOGIST"));
    when(users.findAll()).thenReturn(List.of(admin));
    when(users.findById(authorId)).thenReturn(Optional.of(admin));

    ctx = new AnnotationConfigApplicationContext();
    // Added as ready-made singletons. The notification service and a mail sender are there to be used, so that a
    // signing path wired to them again would be caught. @Async is left off: such a call would send at once.
    var beans = ctx.getBeanFactory();
    beans.registerSingleton("transactionManager", new NoDatabaseTransactions());
    beans.registerSingleton("reports", reports);
    beans.registerSingleton("addenda", mock(AddendumRepository.class));
    beans.registerSingleton("studies", mock(StudyRepository.class));
    beans.registerSingleton("users", users);
    beans.registerSingleton("audit", mock(AuditService.class));
    beans.registerSingleton("dicomSr", dicomSr);
    beans.registerSingleton("mailSender", mailSender);
    beans.registerSingleton("preferences", mock(NotificationPreferenceRepository.class));
    ctx.register(Transactions.class, ReportService.class, NotificationService.class);
    ctx.refresh();
    service = ctx.getBean(ReportService.class);
  }

  @AfterEach
  void stop() {
    ctx.close();
  }

  @Test
  void signingSendsNoEmail() {
    service.signReport(studyId, authorId);

    verify(mailSender, never()).send(any(SimpleMailMessage.class));
  }

  @Test
  void theSrNamesWhoeverSignedNotWhoeverWroteTheDraft() {
    UUID signerId = UUID.randomUUID();
    User signer = user("dr.signer");
    when(users.findById(signerId)).thenReturn(Optional.of(signer));

    service.signReport(studyId, signerId);

    verify(dicomSr).createForReport(any(), any(), eq("dr.signer"));
  }

  private static User user(String username) {
    User user = new User();
    user.setId(UUID.randomUUID());
    user.setUsername(username);
    return user;
  }

  private Report draftReport() {
    Study study = new Study();
    study.setId(studyId);
    study.setPatientName("TEST PATIENT");
    User author = user("dr.reader");
    author.setId(authorId);
    Report report = new Report();
    report.setId(UUID.randomUUID());
    report.setStudy(study);
    report.setAuthor(author);
    report.setContent("Findings");
    return report;
  }
}
