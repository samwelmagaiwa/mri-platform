package mnh.mri.audit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import jakarta.persistence.EntityManagerFactory;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Map;
import java.util.UUID;
import javax.sql.DataSource;
import mnh.mri.auth.repository.AuditLogRepository;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.jpa.repository.config.EnableJpaRepositories;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.transaction.annotation.EnableTransactionManagement;

/**
 * The audit log can be added to and read, and nothing else: checked on a real PostgreSQL, since the rule lives in
 * the database.
 *
 * <p>Opt-in like {@code MigrationsOnPostgresTest}, through {@code MIGRATION_TEST_DB_URL}; it works in a schema of
 * its own and drops it afterwards.
 */
@EnabledIfEnvironmentVariable(named = "MIGRATION_TEST_DB_URL", matches = "jdbc:postgresql:.+")
class AuditLogAppendOnlyOnPostgresTest {

  private static final String URL = System.getenv("MIGRATION_TEST_DB_URL");
  private static final String USER = System.getenv("MIGRATION_TEST_DB_USER");
  private static final String PASSWORD = System.getenv("MIGRATION_TEST_DB_PASSWORD");
  private static final String SCHEMA = "audit_log_test_" + UUID.randomUUID().toString().replace("-", "");

  @Configuration
  @EnableTransactionManagement
  @EnableJpaRepositories(basePackageClasses = AuditLogRepository.class)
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

    @Bean AuditService audit(AuditLogRepository repository) {
      return new AuditService(repository);
    }
  }

  private static Connection db;
  private static AnnotationConfigApplicationContext context;
  private static AuditService audit;

  @BeforeAll
  static void start() throws SQLException {
    Flyway.configure().dataSource(URL, USER, PASSWORD).schemas(SCHEMA).locations("classpath:db/migration")
        .load().migrate();
    db = DriverManager.getConnection(URL, USER, PASSWORD);
    db.setSchema(SCHEMA);
    context = new AnnotationConfigApplicationContext(Wiring.class);
    audit = context.getBean(AuditService.class);
  }

  @AfterAll
  static void stop() throws SQLException {
    if (context != null) context.close();
    if (db != null) {
      try (Statement statement = db.createStatement()) {
        statement.execute("DROP SCHEMA " + SCHEMA + " CASCADE");
      }
      db.close();
    }
  }

  @Test
  void theApplicationStillWritesEntries() throws SQLException {
    UUID user = user("writer");

    // Through the service and JPA, as in the running application: an UPDATE after the insert would be refused.
    audit.log("STUDY_VIEWED", "SUCCESS", user, "study", "s-1", "10.0.0.1", "test agent");
    audit.log("STUDY_SENT", "SUCCESS", user, "study", "s-1", "10.0.0.1", "test agent", Map.of("to", "node-a"));

    assertThat(one("SELECT count(*) FROM audit_log WHERE user_id = '" + user + "'")).isEqualTo("2");
    assertThat(one("SELECT details->>'to' FROM audit_log WHERE user_id = '" + user + "' AND action = 'STUDY_SENT'"))
        .isEqualTo("node-a");
  }

  @Test
  void entriesCannotBeChangedOrRemoved() throws SQLException {
    UUID user = user("kept");
    audit.log("LOGIN", "FAILURE", user, "user", user.toString(), "10.0.0.2", "test agent");

    assertRefused("UPDATE audit_log SET outcome = 'SUCCESS' WHERE user_id = '" + user + "'");
    assertRefused("UPDATE audit_log SET user_id = NULL WHERE user_id = '" + user + "'");
    assertRefused("DELETE FROM audit_log WHERE user_id = '" + user + "'");
    assertRefused("TRUNCATE audit_log");
    assertRefused("TRUNCATE users CASCADE");

    assertThat(one("SELECT outcome FROM audit_log WHERE user_id = '" + user + "'")).isEqualTo("FAILURE");
  }

  @Test
  void aReplicaSessionIsRefusedToo() throws SQLException {
    assumeTrue("on".equals(one("SELECT current_setting('is_superuser')")), "only a superuser can be a replica");
    audit.log("LOGIN", "SUCCESS", user("replica"), "user", "u", "10.0.0.3", "test agent");

    execute("SET session_replication_role = replica");
    try {
      assertRefused("DELETE FROM audit_log");
    } finally {
      execute("SET session_replication_role = origin");
    }
  }

  /** Accounts are deactivated, not removed: a removed one would have to be erased from the log. */
  @Test
  void aUserWhoIsInTheLogCannotBeDeleted() throws SQLException {
    UUID logged = user("logged");
    UUID unused = user("unused");
    audit.log("LOGIN", "SUCCESS", logged, "user", logged.toString(), "10.0.0.4", "test agent");

    assertRefused("DELETE FROM users WHERE id = '" + logged + "'");
    execute("DELETE FROM users WHERE id = '" + unused + "'");

    assertThat(one("SELECT count(*) FROM audit_log WHERE user_id = '" + logged + "'")).isEqualTo("1");
  }

  private static void assertRefused(String sql) {
    assertThatThrownBy(() -> execute(sql))
        .isInstanceOf(SQLException.class)
        .hasMessageContaining("audit_log is append-only");
  }

  private static void execute(String sql) throws SQLException {
    try (Statement statement = db.createStatement()) {
      statement.execute(sql);
    }
  }

  private static String one(String sql) throws SQLException {
    try (Statement statement = db.createStatement(); ResultSet rows = statement.executeQuery(sql)) {
      return rows.next() ? rows.getString(1) : null;
    }
  }

  private static UUID user(String name) throws SQLException {
    String username = name + "-" + UUID.randomUUID().toString().substring(0, 8);
    return UUID.fromString(one("INSERT INTO users (username, email, password_hash) VALUES ('" + username + "', '"
        + username + "@test.invalid', 'x') RETURNING id"));
  }
}
