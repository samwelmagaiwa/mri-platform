package mnh.mri.db;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/**
 * Runs every migration on a real PostgreSQL, then checks what V41 does to the seeded accounts.
 *
 * <p>Opt-in, because it needs an empty database: set {@code MIGRATION_TEST_DB_URL} (with {@code ..._USER} and
 * {@code ..._PASSWORD}) to a throwaway one. CI does. It refuses to run against a database that already has tables.
 */
@EnabledIfEnvironmentVariable(named = "MIGRATION_TEST_DB_URL", matches = "jdbc:postgresql:.+")
class MigrationsOnPostgresTest {

  private static final String URL = System.getenv("MIGRATION_TEST_DB_URL");
  private static final String USER = System.getenv("MIGRATION_TEST_DB_USER");
  private static final String PASSWORD = System.getenv("MIGRATION_TEST_DB_PASSWORD");

  @Test
  void everyMigrationApplies_andV41LocksOnlyAccountsStillOnAPublishedPassword() throws SQLException {
    try (Connection db = DriverManager.getConnection(URL, USER, PASSWORD); Statement sql = db.createStatement()) {
      assertThat(count(sql, "information_schema.tables WHERE table_schema = 'public'"))
          .as("this test needs an empty database").isZero();

      flyway().target(MigrationVersion.fromVersion("40")).load().migrate();
      // The technician has since changed their password: that account must be left alone.
      sql.executeUpdate("UPDATE users SET password_hash = 'changed-since-seeding' WHERE username = 'technician'");
      sql.executeUpdate("INSERT INTO refresh_tokens (user_id, token_hash, expires_at) "
          + "SELECT id, username, now() + interval '1 hour' FROM users "
          + "WHERE username IN ('admin', 'radiologist', 'technician')");

      flyway().load().migrate();

      assertThat(flags(sql, "admin")).isEqualTo("active=true mustChange=true");
      assertThat(flags(sql, "radiologist")).isEqualTo("active=false mustChange=true");
      assertThat(flags(sql, "ml_engineer")).isEqualTo("active=false mustChange=true");
      assertThat(flags(sql, "technician")).isEqualTo("active=true mustChange=false");
      assertThat(count(sql, "refresh_tokens WHERE token_hash = 'technician'")).isOne();
      assertThat(count(sql, "refresh_tokens WHERE token_hash IN ('admin', 'radiologist')")).isZero();
    }
  }

  private static org.flywaydb.core.api.configuration.FluentConfiguration flyway() {
    return Flyway.configure().dataSource(URL, USER, PASSWORD).locations("classpath:db/migration");
  }

  private static long count(Statement sql, String fromWhere) throws SQLException {
    try (ResultSet r = sql.executeQuery("SELECT count(*) FROM " + fromWhere)) {
      r.next();
      return r.getLong(1);
    }
  }

  private static String flags(Statement sql, String username) throws SQLException {
    try (ResultSet r = sql.executeQuery(
        "SELECT is_active, must_change_password FROM users WHERE username = '" + username + "'")) {
      assertThat(r.next()).as("user %s", username).isTrue();
      return "active=" + r.getBoolean(1) + " mustChange=" + r.getBoolean(2);
    }
  }
}
