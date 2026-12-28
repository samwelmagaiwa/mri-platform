package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import jakarta.persistence.EntityManagerFactory;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.AuditLogRepository;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.notification.NotificationService;
import mnh.mri.report.DicomSrService.Copies;
import mnh.mri.report.DicomSrService.SrRef;
import mnh.mri.report.ReportSrService.Outcome;
import mnh.mri.report.dto.AddendumRequest;
import mnh.mri.report.dto.ReportSaveRequest;
import mnh.mri.report.repository.AddendumRepository;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.settings.SystemSettings;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.restclient.RestTemplateBuilder;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.web.client.RestTemplate;

/**
 * The record of each report's PACS copy on a real PostgreSQL, with the real repositories and transactions: the
 * migration, the queries, the row lock and the write after the signature commits, which mocked repositories cannot
 * check. The PACS is a mock, except in the last test.
 *
 * <p>Opt-in like {@code MigrationsOnPostgresTest}, through {@code MIGRATION_TEST_DB_URL} (with {@code ..._USER} and
 * {@code ..._PASSWORD}). It migrates a schema of its own and drops it afterwards.
 */
@EnabledIfEnvironmentVariable(named = "MIGRATION_TEST_DB_URL", matches = "jdbc:postgresql:.+")
class ReportSrOnPostgresTest {

  private static final String URL = System.getenv("MIGRATION_TEST_DB_URL");
  private static final String USER = System.getenv("MIGRATION_TEST_DB_USER");
  private static final String PASSWORD = System.getenv("MIGRATION_TEST_DB_PASSWORD");
  private static final String SCHEMA = "report_sr_test_" + UUID.randomUUID().toString().replace("-", "");
  private static final OffsetDateTime SIGNED_AT = OffsetDateTime.parse("2026-01-02T10:15:00Z");

  private static final DicomSrService SR = mock(DicomSrService.class);

  private static Connection db;
  private static AnnotationConfigApplicationContext context;
  private static ReportSrService service;
  private static ReportService reportService;
  private static ReportRepository reports;

  @Configuration
  @EnableTransactionManagement
  @EnableJpaRepositories(basePackageClasses = {
      ReportRepository.class, AuditLogRepository.class, StudyRepository.class})
  static class Jpa {
    @Bean DataSource dataSource() {
      var dataSource = new DriverManagerDataSource(URL, USER, PASSWORD);
      dataSource.setSchema(SCHEMA);
      return dataSource;
    }

    @Bean LocalContainerEntityManagerFactoryBean entityManagerFactory(DataSource dataSource) {
      var factory = new LocalContainerEntityManagerFactoryBean();
      factory.setDataSource(dataSource);
      factory.setPackagesToScan("mnh.mri");
      factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
      return factory;
    }

    @Bean PlatformTransactionManager transactionManager(EntityManagerFactory entityManagers) {
      return new JpaTransactionManager(entityManagers);
    }

    @Bean AuditService auditService(AuditLogRepository auditLog) {
      return new AuditService(auditLog);
    }

    @Bean ReportSrService reportSrService(ReportRepository reportRepo, AddendumRepository addenda,
        AuditLogRepository auditLog, UserRepository users, AuditService audit, PlatformTransactionManager tx) {
      return new ReportSrService(reportRepo, addenda, auditLog, users, SR, audit, tx);
    }

    @Bean ReportService reportService(ReportRepository reportRepo, AddendumRepository addenda, StudyRepository studies,
        UserRepository users, AuditService audit, ReportSrService reportSr) {
      return new ReportService(
          reportRepo, addenda, studies, users, audit, mock(NotificationService.class), reportSr);
    }
  }

  @BeforeAll
  static void migrate() throws SQLException {
    Flyway.configure().dataSource(URL, USER, PASSWORD).schemas(SCHEMA).locations("classpath:db/migration")
        .load().migrate();
    db = DriverManager.getConnection(URL, USER, PASSWORD);
    db.setSchema(SCHEMA);
    context = new AnnotationConfigApplicationContext(Jpa.class);
    service = context.getBean(ReportSrService.class);
    reportService = context.getBean(ReportService.class);
    reports = context.getBean(ReportRepository.class);
  }

  @AfterAll
  static void dropSchema() throws SQLException {
    if (context != null) {
      context.close();
    }
    try (Connection cleanup = DriverManager.getConnection(URL, USER, PASSWORD);
        Statement sql = cleanup.createStatement()) {
      sql.execute("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE");
    }
    if (db != null) {
      db.close();
    }
  }

  @BeforeEach
  void aPacsWithoutCopies() throws SQLException {
    try (Statement sql = db.createStatement()) {
      sql.executeUpdate("DELETE FROM reports");
      sql.executeUpdate("DELETE FROM studies");
      sql.executeUpdate("DELETE FROM audit_log");
    }
    reset(SR);
    when(SR.findCopies(any(), any(), any())).thenReturn(new Copies(Optional.empty(), List.of()));
    when(SR.store(any(), any(), any(), any())).thenReturn(new SrRef("2.25.1", "2.25.2"));
  }

  @Test
  void theBackfillWritesEachMissingCopyOnceUnderTheSignerAndLeavesTheReportAsItWas() throws SQLException {
    UUID signed = report("SIGNED");
    report("DRAFT");
    signingEntry(signed, "admin", 1);
    Object updatedAt = column(signed, "updated_at");

    var first = service.backfill(user("admin"), null, null);
    var second = service.backfill(user("admin"), null, null);

    assertThat(first.stored()).isEqualTo(1);
    assertThat(first.failed()).isEmpty();
    assertThat(second.stored()).isZero();
    assertThat(second.failed()).isEmpty();
    verify(SR, times(1)).store(any(), eq(List.of()), eq("admin"), eq(List.of()));
    assertThat(column(signed, "sr_sop_instance_uid")).isEqualTo("2.25.2");
    assertThat(column(signed, "sr_series_instance_uid")).isEqualTo("2.25.1");
    assertThat(column(signed, "sr_addendum_count")).isEqualTo(0);
    assertThat(column(signed, "sr_stored_at")).isNotNull();
    assertThat(column(signed, "updated_at")).isEqualTo(updatedAt);
  }

  @Test
  void anAddendumMakesTheRecordedCopyOutdatedAndSavingTheReportKeepsTheRecord() throws SQLException {
    UUID signed = report("SIGNED");
    service.store(signed, "dr.reader", user("admin"));
    assertThat(reports.findIdsWithoutCurrentSr()).isEmpty();

    execute("INSERT INTO report_addenda (report_id, author_id, content) "
        + "SELECT ?, id, 'Correction' FROM users WHERE username = 'admin'", signed);
    assertThat(reports.findIdsWithoutCurrentSr()).containsExactly(signed);

    // A save of an entity read before the record was written must not clear it.
    var stale = reports.findById(signed).orElseThrow();
    stale.setSrSopInstanceUid(null);
    stale.setPdfVersion(7);
    reports.save(stale);

    assertThat(column(signed, "pdf_version")).isEqualTo(7);
    assertThat(column(signed, "sr_sop_instance_uid")).isEqualTo("2.25.2");
  }

  @Test
  void twoRequestsAtOnceWriteTheCopyOnce() throws Exception {
    UUID signed = report("SIGNED");
    when(SR.store(any(), any(), any(), any())).thenAnswer(call -> {
      Thread.sleep(500);
      return new SrRef("2.25.1", "2.25.2");
    });
    UUID admin = user("admin");

    List<CompletableFuture<Outcome>> both = new ArrayList<>();
    for (int i = 0; i < 2; i++) {
      both.add(CompletableFuture.supplyAsync(() -> service.store(signed, "dr.reader", admin)));
    }

    assertThat(List.of(both.get(0).get(30, TimeUnit.SECONDS), both.get(1).get(30, TimeUnit.SECONDS)))
        .containsExactlyInAnyOrder(Outcome.STORED, Outcome.UP_TO_DATE);
    verify(SR, times(1)).store(any(), any(), any(), any());
  }

  @Test
  void theDatabaseRefusesHalfARecord() throws SQLException {
    UUID signed = report("SIGNED");

    assertThatThrownBy(() -> execute("UPDATE reports SET sr_sop_instance_uid = '2.25.9' WHERE id = ?", signed))
        .hasMessageContaining("chk_reports_sr_whole_record");
  }

  @Test
  void signingAndAddingAnAddendumRecordTheCopyAfterTheirCommit() throws SQLException {
    UUID study = study("study-" + UUID.randomUUID());
    reportService.saveReport(study, new ReportSaveRequest("Findings", null), user("admin"));

    UUID report = reportService.signReport(study, user("radiologist")).id();

    assertThat(column(report, "sr_addendum_count")).isEqualTo(0);
    when(SR.store(any(), any(), any(), any())).thenReturn(new SrRef("2.25.1", "2.25.3"));

    reportService.addAddendum(study, new AddendumRequest("Correction"), user("admin"));

    assertThat(column(report, "sr_addendum_count")).isEqualTo(1);
    assertThat(column(report, "sr_sop_instance_uid")).isEqualTo("2.25.3");
    // The superseding SR still names the signer, not whoever added the addendum.
    verify(SR).store(any(), any(), eq("radiologist"), eq(List.of(new SrRef("2.25.1", "2.25.2"))));
  }

  @Test
  @EnabledIfEnvironmentVariable(named = "ORTHANC_TEST_URL", matches = "https?://.+")
  void inARealPacsAnAddendumSupersedesTheSignedCopyAndTheBackfillAddsNothing() throws SQLException {
    String url = System.getenv("ORTHANC_TEST_URL");
    var real = new DicomSrService(
        new OrthancClient(new RestTemplateBuilder(), url, "", ""), SystemSettings.defaults());
    when(SR.store(any(), any(), any(), any())).thenAnswer(call -> real.store(
        call.getArgument(0), call.getArgument(1), call.getArgument(2), call.getArgument(3)));
    when(SR.findCopies(any(), any(), any())).thenAnswer(call -> real.findCopies(
        call.getArgument(0), call.getArgument(1), call.getArgument(2)));
    var rest = new RestTemplate();
    Map<?, ?> image = rest.postForObject(url + "/tools/create-dicom", Map.of("Tags", Map.of(
        "PatientID", "TEST-" + UUID.randomUUID(), "Modality", "MR", "SOPClassUID", "1.2.840.10008.5.1.4.1.1.4")),
        Map.class);
    Object pacsStudy = image.get("ParentStudy");
    UUID study = study((String) pacsStudy);
    reportService.saveReport(study, new ReportSaveRequest("Findings", "Impression"), user("admin"));

    UUID report = reportService.signReport(study, user("radiologist")).id();
    Object signedCopy = column(report, "sr_sop_instance_uid");
    reportService.addAddendum(study, new AddendumRequest("Correction"), user("admin"));
    Object addendedCopy = column(report, "sr_sop_instance_uid");

    assertThat(addendedCopy).isNotNull().isNotEqualTo(signedCopy);
    assertThat(rest.getForObject(url + "/studies/{id}/instances", List.class, pacsStudy))
        .as("the image and two SRs").hasSize(3);

    // As if the record had been lost: the copy is found again, not written again.
    execute("UPDATE reports SET sr_series_instance_uid = NULL, sr_sop_instance_uid = NULL, "
        + "sr_addendum_count = NULL, sr_stored_at = NULL WHERE id = ?", report);
    var backfill = service.backfill(user("admin"), null, null);

    assertThat(backfill.failed()).isEmpty();
    assertThat(backfill.alreadyInPacs()).isEqualTo(1);
    assertThat(backfill.stored()).isZero();
    assertThat(column(report, "sr_sop_instance_uid")).isEqualTo(addendedCopy);
    assertThat(rest.getForObject(url + "/studies/{id}/instances", List.class, pacsStudy)).hasSize(3);
  }

  // ── Rows ──────────────────────────────────────────────────────────────────

  private static UUID study(String orthancId) throws SQLException {
    return id("INSERT INTO studies (orthanc_id) VALUES (?) RETURNING id", orthancId);
  }

  private static UUID report(String status) throws SQLException {
    UUID study = study("study-" + UUID.randomUUID());
    return id("INSERT INTO reports (study_id, author_id, status, content, signed_at) "
        + "SELECT ?, id, ?, 'Findings', ? FROM users WHERE username = 'admin' RETURNING id",
        study, status, "SIGNED".equals(status) ? SIGNED_AT : null);
  }

  private static void signingEntry(UUID report, String username, int secondsAfter) throws SQLException {
    execute("INSERT INTO audit_log (user_id, action, resource_type, resource_id, outcome, created_at) "
        + "SELECT id, 'REPORT_SIGNED', 'report', ?, 'SUCCESS', ? FROM users WHERE username = ?",
        report.toString(), SIGNED_AT.plusSeconds(secondsAfter), username);
  }

  private static UUID user(String username) throws SQLException {
    return id("SELECT id FROM users WHERE username = ?", username);
  }

  private static Object column(UUID report, String name) throws SQLException {
    try (PreparedStatement sql = prepare("SELECT " + name + " FROM reports WHERE id = ?", report);
        ResultSet r = sql.executeQuery()) {
      r.next();
      return r.getObject(1);
    }
  }

  private static UUID id(String query, Object... values) throws SQLException {
    try (PreparedStatement sql = prepare(query, values); ResultSet r = sql.executeQuery()) {
      r.next();
      return r.getObject(1, UUID.class);
    }
  }

  private static void execute(String statement, Object... values) throws SQLException {
    try (PreparedStatement sql = prepare(statement, values)) {
      sql.executeUpdate();
    }
  }

  private static PreparedStatement prepare(String statement, Object... values) throws SQLException {
    PreparedStatement sql = db.prepareStatement(statement);
    for (int i = 0; i < values.length; i++) {
      sql.setObject(i + 1, values[i]);
    }
    return sql;
  }
}
