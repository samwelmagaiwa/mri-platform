package mnh.mri.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.analysis.repository.AnalysisJobRepository;
import org.assertj.core.api.InstanceOfAssertFactories;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;

/**
 * Calls the analytics endpoint on a real PostgreSQL: its query is native SQL, which a mocked repository cannot check.
 *
 * <p>Opt-in like {@code MigrationsOnPostgresTest}, through {@code MIGRATION_TEST_DB_URL} (with {@code ..._USER} and
 * {@code ..._PASSWORD}). It migrates a schema of its own and drops it afterwards, so {@code public} stays empty for
 * the migration test.
 */
@EnabledIfEnvironmentVariable(named = "MIGRATION_TEST_DB_URL", matches = "jdbc:postgresql:.+")
class AnalyticsOnPostgresTest {

  private static final String URL = System.getenv("MIGRATION_TEST_DB_URL");
  private static final String USER = System.getenv("MIGRATION_TEST_DB_USER");
  private static final String PASSWORD = System.getenv("MIGRATION_TEST_DB_PASSWORD");
  private static final String SCHEMA = "analytics_test_" + UUID.randomUUID().toString().replace("-", "");
  private static final OffsetDateTime REQUESTED_AT = OffsetDateTime.parse("2026-01-01T10:00:00Z");

  private static Connection db;
  private static EntityManagerFactory entityManagers;
  private static UUID study;

  private EntityManager entityManager;
  private AnalyticsController controller;

  @BeforeAll
  static void migrate() throws SQLException {
    Flyway.configure().dataSource(URL, USER, PASSWORD).schemas(SCHEMA).locations("classpath:db/migration")
        .load().migrate();

    db = DriverManager.getConnection(URL, USER, PASSWORD);
    db.setSchema(SCHEMA);
    study = insert("INSERT INTO studies (orthanc_id) VALUES ('analytics-study') RETURNING id");

    var dataSource = new DriverManagerDataSource(URL, USER, PASSWORD);
    dataSource.setSchema(SCHEMA);
    var factory = new LocalContainerEntityManagerFactoryBean();
    factory.setDataSource(dataSource);
    factory.setPackagesToScan("mnh.mri");
    factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
    factory.afterPropertiesSet();
    entityManagers = factory.getObject();
  }

  @AfterAll
  static void dropSchema() throws SQLException {
    if (entityManagers != null) {
      entityManagers.close();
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
  void startWithNoJobs() throws SQLException {
    try (Statement sql = db.createStatement()) {
      sql.executeUpdate("DELETE FROM analysis_jobs");
    }
    entityManager = entityManagers.createEntityManager();
    controller = new AnalyticsController(
        new JpaRepositoryFactory(entityManager).getRepository(AnalysisJobRepository.class));
  }

  @AfterEach
  void closeEntityManager() {
    entityManager.close();
  }

  @Test
  void noJobsGivesZeroTotalsAndNoModels() {
    assertThat(controller.analytics()).isEqualTo(Map.of(
        "overallTotal", 0L, "overallAccepted", 0L, "avgTurnaroundMs", 0.0, "byModel", List.of()));
  }

  @Test
  void jobsThatHaveNotCompletedAreCountedWithZeroTurnaround() throws SQLException {
    UUID model = modelVersion("pending-model", "1.0");
    job(model, null, null);
    job(model, null, null);

    assertThat(controller.analytics()).isEqualTo(Map.of(
        "overallTotal", 2L, "overallAccepted", 0L, "avgTurnaroundMs", 0.0,
        "byModel", List.of(row("pending-model", 2, 0, 0.0))));
  }

  @Test
  void countsAcceptancesAndAveragesCompletedJobsPerModelAcrossVersions() throws SQLException {
    UUID lungV1 = modelVersion("lung", "1.0");
    UUID lungV2 = modelVersion("lung", "2.0");
    UUID brain = modelVersion("brain", "1.0");
    job(lungV1, 2, true);
    job(lungV2, 4, false);
    job(lungV2, null, null);
    job(brain, 10, true);

    Map<String, Object> analytics = controller.analytics();

    assertThat(analytics).containsEntry("overallTotal", 4L).containsEntry("overallAccepted", 2L);
    // One row per model name: the web client tracks its list by "model", so a name must not repeat.
    assertThat(analytics.get("byModel")).asInstanceOf(InstanceOfAssertFactories.LIST)
        .containsExactlyInAnyOrder(row("lung", 3, 1, 3000.0), row("brain", 1, 1, 10000.0));
  }

  @Test
  void overallTurnaroundIsTheMeanOverCompletedJobs() throws SQLException {
    UUID busy = modelVersion("busy", "1.0");
    UUID rare = modelVersion("rare", "1.0");
    UUID idle = modelVersion("idle", "1.0");
    job(busy, 2, null);
    job(busy, 4, null);
    job(busy, null, null);
    job(rare, 12, null);
    job(idle, null, null);

    // (2 + 4 + 12) s over three completed jobs. Averaging the model means would give 5 s.
    assertThat(controller.analytics()).containsEntry("avgTurnaroundMs", 6000.0);
  }

  private static Map<String, Object> row(String model, long total, long accepted, double avgTurnaroundMs) {
    return Map.of("model", model, "total", total, "accepted", accepted, "avgTurnaroundMs", avgTurnaroundMs);
  }

  private static UUID modelVersion(String name, String version) throws SQLException {
    return insert("INSERT INTO model_versions (name, version, created_by) "
        + "SELECT ?, ?, id FROM users WHERE username = 'admin' RETURNING id", name, version);
  }

  /** A job that finished {@code turnaroundSeconds} after it was requested, or is still open when that is null. */
  private static void job(UUID modelVersion, Integer turnaroundSeconds, Boolean accepted) throws SQLException {
    insert("INSERT INTO analysis_jobs (study_id, model_version_id, requested_by, requested_at, completed_at, accepted) "
        + "SELECT ?, ?, id, ?, ?, ? FROM users WHERE username = 'admin' RETURNING id",
        study, modelVersion, REQUESTED_AT,
        turnaroundSeconds == null ? null : REQUESTED_AT.plusSeconds(turnaroundSeconds), accepted);
  }

  private static UUID insert(String statement, Object... values) throws SQLException {
    try (PreparedStatement sql = db.prepareStatement(statement)) {
      for (int i = 0; i < values.length; i++) {
        sql.setObject(i + 1, values[i]);
      }
      try (ResultSet r = sql.executeQuery()) {
        r.next();
        return r.getObject(1, UUID.class);
      }
    }
  }
}
