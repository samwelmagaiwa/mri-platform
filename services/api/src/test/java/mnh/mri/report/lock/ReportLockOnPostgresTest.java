package mnh.mri.report.lock;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import jakarta.persistence.EntityManagerFactory;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.notification.NotificationService;
import mnh.mri.report.DicomSrService;
import mnh.mri.report.ReportService;
import mnh.mri.report.dto.AddendumRequest;
import mnh.mri.report.dto.ReportDto;
import mnh.mri.report.dto.ReportSaveRequest;
import mnh.mri.report.repository.AddendumRepository;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.study.repository.StudyRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.springframework.web.server.ResponseStatusException;

/**
 * One writer per report, on a real PostgreSQL with real transactions: the lease is taken by one SQL statement, and
 * two requests arriving together are what a mocked repository cannot show.
 *
 * <p>Opt-in like {@code MigrationsOnPostgresTest}, through {@code MIGRATION_TEST_DB_URL}; it works in a schema of
 * its own and drops it afterwards.
 */
@EnabledIfEnvironmentVariable(named = "MIGRATION_TEST_DB_URL", matches = "jdbc:postgresql:.+")
class ReportLockOnPostgresTest {

  private static final String URL = System.getenv("MIGRATION_TEST_DB_URL");
  private static final String USER = System.getenv("MIGRATION_TEST_DB_USER");
  private static final String PASSWORD = System.getenv("MIGRATION_TEST_DB_PASSWORD");
  private static final String SCHEMA = "report_lock_test_" + UUID.randomUUID().toString().replace("-", "");

  @Configuration
  @EnableTransactionManagement
  @EnableJpaRepositories(basePackageClasses = {
      ReportLockRepository.class, ReportRepository.class, StudyRepository.class, UserRepository.class})
  static class Wiring {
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

    @Bean JpaTransactionManager transactionManager(EntityManagerFactory factory) {
      return new JpaTransactionManager(factory);
    }

    @Bean ReportLockService locks(ReportLockRepository repository, StudyRepository studies) {
      return new ReportLockService(repository, studies, java.time.Duration.ofMinutes(2));
    }

    @Bean ReportService reports(ReportRepository reports, AddendumRepository addenda, StudyRepository studies,
        UserRepository users, ReportLockService locks) {
      return new ReportService(reports, addenda, studies, users, mock(AuditService.class),
          mock(NotificationService.class), mock(DicomSrService.class), locks);
    }
  }

  private static Connection db;
  private static AnnotationConfigApplicationContext context;
  private static ReportLockService locks;
  private static ReportService reports;

  private UUID study;
  private UUID amina;
  private UUID baraka;

  @BeforeAll
  static void start() throws SQLException {
    Flyway.configure().dataSource(URL, USER, PASSWORD).schemas(SCHEMA).locations("classpath:db/migration")
        .load().migrate();
    db = DriverManager.getConnection(URL, USER, PASSWORD);
    db.setSchema(SCHEMA);
    context = new AnnotationConfigApplicationContext(Wiring.class);
    locks = context.getBean(ReportLockService.class);
    reports = context.getBean(ReportService.class);
  }

  @AfterAll
  static void stop() throws SQLException {
    if (context != null) {
      context.close();
    }
    if (db != null) {
      try (Statement sql = db.createStatement()) {
        sql.execute("DROP SCHEMA IF EXISTS " + SCHEMA + " CASCADE");
      }
      db.close();
    }
  }

  @BeforeEach
  void oneStudyAndTwoRadiologists() throws SQLException {
    String run = UUID.randomUUID().toString().substring(0, 8);
    study = insert("INSERT INTO studies (orthanc_id) VALUES ('lock-" + run + "') RETURNING id");
    amina = user("amina-" + run);
    baraka = user("baraka-" + run);
  }

  @Test
  void theSecondPersonIsToldWhoIsWorking_andMayNotWrite() throws SQLException {
    assertThat(locks.claim(study, amina).mine()).isTrue();

    assertRefused(() -> locks.claim(study, baraka), HttpStatus.LOCKED, username(amina));
    assertRefused(() -> reports.saveReport(study, draft("Baraka's text", 0), baraka), HttpStatus.LOCKED, username(amina));

    ReportLockDto seen = locks.state(study, baraka);
    assertThat(seen.locked()).isTrue();
    assertThat(seen.mine()).isFalse();
    assertThat(seen.holder()).isEqualTo(username(amina));
    assertThat(reports.findReport(study)).isEmpty();
    assertThat(locks.claim(study, amina).mine()).as("the holder renews").isTrue();
  }

  @Test
  void onlyTheHolderCanReleaseIt() {
    locks.claim(study, amina);
    locks.release(study, baraka);
    assertThat(locks.state(study, amina).mine()).isTrue();

    locks.release(study, amina);
    assertThat(locks.state(study, baraka).locked()).isFalse();
    assertThat(locks.claim(study, baraka).mine()).isTrue();
  }

  @Test
  void aLeaseThatIsNotRenewedRunsOut() throws SQLException {
    locks.claim(study, amina);
    try (Statement sql = db.createStatement()) {
      sql.executeUpdate("UPDATE report_locks SET expires_at = now() - interval '1 second' WHERE study_id = '" + study + "'");
    }

    assertThat(locks.state(study, baraka).locked()).isFalse();
    assertThat(locks.claim(study, baraka).mine()).isTrue();
  }

  @Test
  void aSaveOrSignatureFromAnOldCopyIsRefused() {
    ReportDto first = reports.saveReport(study, draft("first", 0), amina);
    ReportDto second = reports.saveReport(study, draft("second", first.revision()), amina);
    assertThat(second.revision()).isEqualTo(first.revision() + 1);
    locks.release(study, amina);

    assertRefused(() -> reports.saveReport(study, draft("from the old copy", first.revision()), baraka),
        HttpStatus.CONFLICT, "changed this report");
    assertRefused(() -> reports.signReport(study, baraka, first.revision()), HttpStatus.CONFLICT, "changed this report");
    assertThat(reports.findReport(study)).get().extracting(ReportDto::content).isEqualTo("second");
    assertThat(locks.state(study, amina).locked()).as("a refused write keeps no lease").isFalse();

    // Desktop programs installed before revisions existed send none, and can still save.
    assertThat(reports.saveReport(study, new ReportSaveRequest("no revision", null, null), baraka).content())
        .isEqualTo("no revision");
  }

  @Test
  void signingAndAddingAnAddendumFreeTheReport() {
    ReportDto draft = reports.saveReport(study, draft("findings", 0), amina);
    reports.signReport(study, amina, draft.revision());
    assertThat(locks.state(study, baraka).locked()).isFalse();

    locks.claim(study, baraka);
    assertRefused(() -> reports.addAddendum(study, new AddendumRequest("too"), amina), HttpStatus.LOCKED, username(baraka));
    assertThat(reports.addAddendum(study, new AddendumRequest("correction"), baraka).addenda()).hasSize(1);
    assertThat(locks.state(study, amina).locked()).isFalse();
  }

  @Test
  void ofTwoPeopleStartingAtTheSameMoment_exactlyOneGetsTheReport() throws Exception {
    for (int round = 0; round < 20; round++) {
      List<Boolean> won = together(
          () -> locks.claim(study, amina), () -> locks.claim(study, baraka));
      assertThat(won).as("round %d", round).containsExactlyInAnyOrder(true, false);
      locks.release(study, amina);
      locks.release(study, baraka);
    }
  }

  @Test
  void twoSavesOfTheSameCopyDoNotOverwriteEachOther() throws Exception {
    // The same account in two windows holds one lease, so only the revision keeps the second save out.
    long revision = reports.saveReport(study, draft("start", 0), amina).revision();
    for (int round = 0; round < 10; round++) {
      long base = revision;
      List<Boolean> won = together(
          () -> reports.saveReport(study, draft("window one", base), amina),
          () -> reports.saveReport(study, draft("window two", base), amina));
      assertThat(won).as("round %d", round).containsExactlyInAnyOrder(true, false);
      revision = reports.findReport(study).orElseThrow().revision();
      assertThat(revision).isEqualTo(base + 1);
    }
  }

  private static ReportSaveRequest draft(String content, long baseRevision) {
    return new ReportSaveRequest(content, null, baseRevision);
  }

  private static void assertRefused(Runnable write, HttpStatus status, String because) {
    assertThatThrownBy(write::run)
        .isInstanceOfSatisfying(ResponseStatusException.class, e -> {
          assertThat(e.getStatusCode()).isEqualTo(status);
          assertThat(e.getReason()).contains(because);
        });
  }

  /** Runs both at once; true for each that went through, false for each the server refused. */
  private static List<Boolean> together(Runnable first, Runnable second) throws Exception {
    ExecutorService pool = Executors.newFixedThreadPool(2);
    try {
      CyclicBarrier startLine = new CyclicBarrier(2);
      List<Future<Boolean>> futures = new ArrayList<>();
      for (Runnable task : List.of(first, second)) {
        futures.add(pool.submit(() -> {
          startLine.await(10, TimeUnit.SECONDS);
          try {
            task.run();
            return true;
          } catch (ResponseStatusException refused) {
            return false;
          }
        }));
      }
      List<Boolean> results = new ArrayList<>();
      for (Future<Boolean> future : futures) {
        results.add(future.get(30, TimeUnit.SECONDS));
      }
      return results;
    } finally {
      pool.shutdownNow();
    }
  }

  private static UUID user(String username) throws SQLException {
    return insert("INSERT INTO users (username, email, password_hash) VALUES ('" + username + "', '" + username
        + "@example.test', 'not-a-password') RETURNING id");
  }

  private static String username(UUID id) {
    try (Statement sql = db.createStatement();
        ResultSet row = sql.executeQuery("SELECT username FROM users WHERE id = '" + id + "'")) {
      row.next();
      return row.getString(1);
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }

  private static UUID insert(String statement) throws SQLException {
    try (Statement sql = db.createStatement(); ResultSet row = sql.executeQuery(statement)) {
      row.next();
      return row.getObject(1, UUID.class);
    }
  }
}
