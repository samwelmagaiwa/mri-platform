package mnh.mri.dicomnode;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** The statements of the temporary-copy tables, against the real database. */
@EnabledIfEnvironmentVariable(named = "MIGRATION_TEST_DB_URL", matches = "jdbc:postgresql:.+")
class RemoteCopyStoreOnPostgresTest {

  private static final String URL = System.getenv("MIGRATION_TEST_DB_URL");
  private static final String USER = System.getenv("MIGRATION_TEST_DB_USER");
  private static final String PASSWORD = System.getenv("MIGRATION_TEST_DB_PASSWORD");
  private static final String SCHEMA = "remote_copy_test_" + UUID.randomUUID().toString().replace("-", "");

  private static RemoteCopyStore copies;

  @BeforeAll
  static void migrate() {
    Flyway.configure().dataSource(URL, USER, PASSWORD).schemas(SCHEMA).locations("classpath:db/migration")
        .load().migrate();
    var dataSource = new DriverManagerDataSource(URL, USER, PASSWORD);
    dataSource.setSchema(SCHEMA);
    copies = new RemoteCopyStore(new JdbcTemplate(dataSource));
  }

  @AfterAll
  static void drop() throws SQLException {
    try (var db = DriverManager.getConnection(URL, USER, PASSWORD); var statement = db.createStatement()) {
      statement.execute("DROP SCHEMA " + SCHEMA + " CASCADE");
    }
  }

  /** Sets when the study was last opened. */
  private static void openedAt(String study, Instant when) {
    copies.opened(study, when, Instant.now().plus(Duration.ofDays(1)));
  }

  @Test
  void aCopyIsIncompleteWhileItIsFetchedAndAgainWhenFetchedAfresh() {
    copies.begin("1.1", "CLV");
    assertThat(copies.find("1.1")).contains(new RemoteCopyStore.Copy("CLV", false));
    copies.completed("1.1");
    assertThat(copies.find("1.1")).contains(new RemoteCopyStore.Copy("CLV", true));
    copies.begin("1.1", "PACS2");
    assertThat(copies.find("1.1")).contains(new RemoteCopyStore.Copy("PACS2", false));
    assertThat(copies.find("9.9")).isEmpty();
  }

  @Test
  void onlyUnusedCopiesThatStillHoldImagesAreOfferedForRemoval() {
    Instant cutoff = Instant.now().minus(Duration.ofHours(24));
    for (String study : new String[] {"2.1", "2.2", "2.3"}) {
      copies.begin(study, "CLV");
      copies.completed(study);
    }
    copies.addImage("2.1", "old");
    copies.addImage("2.1", "old");
    copies.addImage("2.2", "recent");
    openedAt("2.1", cutoff.minusSeconds(60));
    openedAt("2.3", cutoff.minusSeconds(60)); // no images

    assertThat(copies.unusedSince(cutoff)).containsExactly("2.1");
    assertThat(copies.images("2.1")).containsExactly("old");
    assertThat(copies.release("2.2", cutoff)).as("opened recently").isFalse();
    assertThat(copies.release("2.1", cutoff)).isTrue();
    assertThat(copies.find("2.1")).contains(new RemoteCopyStore.Copy("CLV", false));

    copies.removeImage("2.1", "old");
    assertThat(copies.unusedSince(cutoff)).isEmpty();
  }

  @Test
  void useIsNotedOnlyNowAndThen() {
    copies.begin("3.1", "CLV");
    copies.addImage("3.1", "x");
    Instant cutoff = Instant.now().minus(Duration.ofHours(24));
    openedAt("3.1", cutoff.minusSeconds(60));

    // The last note is not old enough to be replaced: nothing is written.
    copies.opened("3.1", Instant.now(), cutoff.minusSeconds(120));
    assertThat(copies.unusedSince(cutoff)).contains("3.1");

    copies.opened("3.1", Instant.now(), Instant.now().minus(Duration.ofMinutes(5)));
    assertThat(copies.unusedSince(cutoff)).doesNotContain("3.1");
  }
}
