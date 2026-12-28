package mnh.mri.study;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.after;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import jakarta.persistence.EntityManagerFactory;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import mnh.mri.analysis.repository.AnalysisJobRepository;
import mnh.mri.analysis.repository.SuggestedRegionRepository;
import mnh.mri.assignment.repository.AssignmentRepository;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.fhir.FhirService;
import mnh.mri.fhir.order.FhirOrderRepository;
import mnh.mri.mwl.OrderPriorityResolver;
import mnh.mri.mwl.repository.WorklistEntryRepository;
import mnh.mri.notification.NotificationPreferenceRepository;
import mnh.mri.notification.NotificationService;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.series.repository.SeriesRepository;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.entity.StudyPriority;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.OrthancStudyInfo;
import mnh.mri.worklist.WorklistSseController;
import org.flywaydb.core.Flyway;
import org.hibernate.boot.model.naming.CamelCaseToUnderscoresNamingStrategy;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.ArgumentCaptor;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.scheduling.annotation.EnableAsync;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * From order to STAT e-mail, with the real services, transactions and repositories on a migrated PostgreSQL.
 *
 * <p>Opt-in like {@code MigrationsOnPostgresTest} (same variables, CI sets them). It works in a schema of its own,
 * which it drops afterwards, so the empty {@code public} schema that test needs stays empty.
 */
@EnabledIfEnvironmentVariable(named = "MIGRATION_TEST_DB_URL", matches = "jdbc:postgresql:.+")
class StatArrivalOnPostgresTest {

  private static final String URL = System.getenv("MIGRATION_TEST_DB_URL");
  private static final String USER = System.getenv("MIGRATION_TEST_DB_USER");
  private static final String PASSWORD = System.getenv("MIGRATION_TEST_DB_PASSWORD");
  private static final String SCHEMA = "stat_arrival_test";
  private static final String[] RECIPIENTS = {"admin@example.test", "hod@example.test", "radiologist@example.test"};

  private static final JavaMailSender mail = mock(JavaMailSender.class);
  private static final OrthancClient orthanc = mock(OrthancClient.class);
  private static AnnotationConfigApplicationContext ctx;
  private static StudyService studies;
  private static JdbcTemplate db;

  @Configuration
  @EnableAsync
  @EnableTransactionManagement
  @EnableJpaRepositories(basePackageClasses = {StudyRepository.class, WorklistEntryRepository.class,
      FhirOrderRepository.class, UserRepository.class, NotificationPreferenceRepository.class})
  static class Jpa {
    @Bean
    DataSource dataSource() {
      String separator = URL.contains("?") ? "&" : "?";
      return new DriverManagerDataSource(URL + separator + "currentSchema=" + SCHEMA, USER, PASSWORD);
    }

    @Bean
    LocalContainerEntityManagerFactoryBean entityManagerFactory(DataSource dataSource) {
      var factory = new LocalContainerEntityManagerFactoryBean();
      factory.setDataSource(dataSource);
      factory.setPackagesToScan("mnh.mri.study.entity", "mnh.mri.mwl.entity", "mnh.mri.fhir.order",
          "mnh.mri.auth.entity", "mnh.mri.notification");
      factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
      // As in production: Flyway owns the schema and Hibernate only checks the mappings against it.
      factory.setJpaPropertyMap(Map.of("hibernate.hbm2ddl.auto", "validate",
          "hibernate.physical_naming_strategy", CamelCaseToUnderscoresNamingStrategy.class.getName()));
      return factory;
    }

    @Bean
    PlatformTransactionManager transactionManager(EntityManagerFactory factory) {
      return new JpaTransactionManager(factory);
    }
  }

  @BeforeAll
  static void start() throws SQLException {
    dropSchema();
    Flyway.configure().dataSource(URL, USER, PASSWORD).schemas(SCHEMA).locations("classpath:db/migration")
        .load().migrate();

    ctx = new AnnotationConfigApplicationContext();
    var beans = ctx.getBeanFactory();
    beans.registerSingleton("series", mock(SeriesRepository.class));
    beans.registerSingleton("grants", mock(ClinicianPatientAccessRepository.class));
    beans.registerSingleton("fhir", mock(FhirService.class));
    beans.registerSingleton("jobs", mock(AnalysisJobRepository.class));
    beans.registerSingleton("regions", mock(SuggestedRegionRepository.class));
    beans.registerSingleton("assignments", mock(AssignmentRepository.class));
    beans.registerSingleton("reports", mock(ReportRepository.class));
    beans.registerSingleton("sse", mock(WorklistSseController.class));
    beans.registerSingleton("orthanc", orthanc);
    beans.registerSingleton("mailSender", mail);
    ctx.register(Jpa.class, StudyService.class, NotificationService.class, OrderPriorityResolver.class);
    ctx.refresh();
    studies = ctx.getBean(StudyService.class);
    db = new JdbcTemplate(ctx.getBean(DataSource.class));

    db.update("UPDATE users SET is_active = false");
    user("radiologist", "RADIOLOGIST");
    user("hod", "RADIOLOGY_HOD");
    user("admin", "ADMIN");
    user("technician", "TECHNICIAN");
    user("doctor", "CLINICIAN");
  }

  @AfterAll
  static void stop() throws SQLException {
    if (ctx != null) ctx.close();
    dropSchema();
  }

  @BeforeEach
  void clean() {
    db.execute("TRUNCATE studies, worklist_entries, fhir_orders CASCADE");
    reset(mail, orthanc);
  }

  @Test
  void aStudyArrivingForAStatBookingIsStatAndAnnouncedOnce() {
    String uid = booking("ACC-1", "STAT", "PUBLISHED");
    orthancReports("orthanc-1", uid, "ACC-1");

    arrive("orthanc-1", uid, "ACC-1");

    assertThat(priority("orthanc-1")).isEqualTo(StudyPriority.STAT);
    assertMailedOnce("STAT Study Arrived — TEST^PATIENT");

    studies.enrichStudyFromOrthanc("orthanc-1"); // a late series makes Orthanc report the study again

    assertMailedOnce("STAT Study Arrived — TEST^PATIENT");
  }

  @Test
  void matchesTheAccessionNumberWhenTheScannerDidNotUseTheBookingUid() {
    booking("ACC-2", "STAT", "SCHEDULED");

    arrive("orthanc-2", "1.2.3.999", "ACC-2");

    assertThat(priority("orthanc-2")).isEqualTo(StudyPriority.STAT);
    assertMailedOnce("STAT Study Arrived — TEST^PATIENT");
  }

  @Test
  void takesThePriorityOfAFhirOrderThatNeverReachedTheWorklist() {
    db.update("INSERT INTO fhir_orders (fhir_request_id, accession_number, priority) VALUES ('sr-1', 'ACC-3', 'stat')");

    arrive("orthanc-3", "1.2.3.3", "ACC-3");

    assertThat(priority("orthanc-3")).isEqualTo(StudyPriority.STAT);
    assertMailedOnce("STAT Study Arrived — TEST^PATIENT");
  }

  @Test
  void urgentIsInheritedWithoutAnEmail() {
    String uid = booking("ACC-4", "URGENT", "PUBLISHED");

    arrive("orthanc-4", uid, "ACC-4");

    assertThat(priority("orthanc-4")).isEqualTo(StudyPriority.URGENT);
    assertNoMail();
  }

  @Test
  void cancelledAndAlreadyFulfilledBookingsDoNotCount() {
    booking("ACC-5", "STAT", "CANCELLED");
    booking("ACC-6", "STAT", "COMPLETED"); // e.g. the series split off a study that has already arrived

    arrive("orthanc-5", "1.2.3.5", "ACC-5");
    arrive("orthanc-6", "1.2.3.6", "ACC-6");
    arrive("orthanc-7", "1.2.3.7", null);

    assertThat(List.of(priority("orthanc-5"), priority("orthanc-6"), priority("orthanc-7")))
        .containsOnly(StudyPriority.ROUTINE);
    assertNoMail();
  }

  @Test
  void aStudyIdentifiedOnlyLaterIsAnnouncedThen() {
    String uid = booking("ACC-8", "STAT", "PUBLISHED");
    arriveUnidentified("orthanc-8");
    assertNoMail();
    orthancReports("orthanc-8", uid, "ACC-8");

    studies.enrichStudyFromOrthanc("orthanc-8");
    studies.enrichStudyFromOrthanc("orthanc-8");

    assertThat(priority("orthanc-8")).isEqualTo(StudyPriority.STAT);
    assertMailedOnce("STAT Study Arrived — TEST^PATIENT");
  }

  @Test
  void twoThreadsIdentifyingTheSameStudySendOneNotice() throws Exception {
    String uid = booking("ACC-9", "STAT", "PUBLISHED");
    arriveUnidentified("orthanc-9");
    // Both threads have read the unidentified study before either of them goes on.
    var bothRead = new CyclicBarrier(2);
    when(orthanc.fetchStudy("orthanc-9")).thenAnswer(call -> {
      bothRead.await(10, TimeUnit.SECONDS);
      return info(uid, "ACC-9");
    });

    CompletableFuture.allOf(
        CompletableFuture.runAsync(() -> studies.enrichStudyFromOrthanc("orthanc-9")),
        CompletableFuture.runAsync(() -> studies.enrichStudyFromOrthanc("orthanc-9")))
        .get(30, TimeUnit.SECONDS);

    assertMailedOnce("STAT Study Arrived — TEST^PATIENT");
  }

  @Test
  void aRegistrationThatRollsBackSendsNothingAndCanBeAnnouncedLater() {
    String uid = booking("ACC-10", "STAT", "PUBLISHED");
    var transaction = new TransactionTemplate(ctx.getBean(PlatformTransactionManager.class));

    transaction.executeWithoutResult(status -> {
      arrive("orthanc-10", uid, "ACC-10");
      status.setRollbackOnly();
    });
    assertNoMail();

    arrive("orthanc-10", uid, "ACC-10");

    assertMailedOnce("STAT Study Arrived — TEST^PATIENT");
  }

  // ── Fixtures ──────────────────────────────────────────────────────────────

  private static void user(String name, String role) {
    UUID id = UUID.randomUUID();
    db.update("INSERT INTO users (id, username, email, password_hash) VALUES (?, ?, ?, 'unused')",
        id, "it_" + name, name + "@example.test");
    db.update("INSERT INTO user_roles (user_id, role_id) SELECT ?, id FROM roles WHERE name = ?", id, role);
  }

  /** Books an examination and returns its StudyInstanceUID. */
  private static String booking(String accession, String priority, String status) {
    String uid = "2.25." + accession.hashCode();
    db.update("INSERT INTO worklist_entries (source, accession_number, study_instance_uid, patient_id, patient_name, "
        + "modality, scheduled_start, procedure_description, priority, status) "
        + "VALUES ('MANUAL', ?, ?, 'P-1', 'TEST^PATIENT', 'MR', now(), 'MRI brain', ?, ?)",
        accession, uid, priority, status);
    return uid;
  }

  private static void arrive(String orthancId, String uid, String accession) {
    studies.createStudy(new StudyCreateDto(orthancId, "P-1", "TEST^PATIENT", null, null, accession, "MR"),
        uid, (short) 1, 1, StudyStatus.RECEIVED);
  }

  /** What ingestion does when Orthanc cannot describe the study yet. */
  private static void arriveUnidentified(String orthancId) {
    studies.createStudy(new StudyCreateDto(orthancId, null, null, null, null, null, null),
        null, (short) 0, 0, StudyStatus.PROCESSING);
  }

  private static OrthancStudyInfo info(String uid, String accession) {
    return new OrthancStudyInfo(uid, "P-1", "TEST^PATIENT", null, null, accession, "MR", 1, 1);
  }

  private static void orthancReports(String orthancId, String uid, String accession) {
    when(orthanc.fetchStudy(orthancId)).thenReturn(info(uid, accession));
  }

  private static StudyPriority priority(String orthancId) {
    return StudyPriority.valueOf(
        db.queryForObject("SELECT priority FROM studies WHERE orthanc_id = ?", String.class, orthancId));
  }

  /** One notice: one e-mail to each radiologist and administrator, none to anyone else. */
  private static void assertMailedOnce(String subject) {
    // Waits out any extra e-mail first. Captured afterwards: a captor inside after() collects on every re-check.
    verify(mail, after(1000).times(RECIPIENTS.length)).send(any(SimpleMailMessage.class));
    var sent = ArgumentCaptor.forClass(SimpleMailMessage.class);
    verify(mail, times(RECIPIENTS.length)).send(sent.capture());
    assertThat(sent.getAllValues()).extracting(m -> m.getTo()[0]).containsExactlyInAnyOrder(RECIPIENTS);
    assertThat(sent.getAllValues()).extracting(SimpleMailMessage::getSubject).containsOnly(subject);
  }

  private static void assertNoMail() {
    verify(mail, after(500).never()).send(any(SimpleMailMessage.class));
  }

  private static void dropSchema() throws SQLException {
    try (Connection connection = DriverManager.getConnection(URL, USER, PASSWORD);
        Statement sql = connection.createStatement()) {
      sql.execute("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE");
    }
  }
}
