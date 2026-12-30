package mnh.mri.dicomnode;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Which studies here are temporary copies of another server's, and which images were brought for them. */
@Repository
public class RemoteCopyStore {

  /** {@code complete}: every image the other server listed is here. */
  public record Copy(String node, boolean complete) {}

  private final JdbcTemplate jdbc;

  public RemoteCopyStore(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  /** A fetch is starting: the copy is incomplete until {@link #completed}. */
  public void begin(String studyUid, String node) {
    jdbc.update("INSERT INTO remote_copies (study_instance_uid, node, complete, last_opened_at) VALUES (?, ?, FALSE, ?) "
        + "ON CONFLICT (study_instance_uid) DO UPDATE SET node = EXCLUDED.node, complete = FALSE, "
        + "last_opened_at = EXCLUDED.last_opened_at", studyUid, node, Timestamp.from(Instant.now()));
  }

  public void addImage(String studyUid, String orthancId) {
    jdbc.update("INSERT INTO remote_copy_images (study_instance_uid, orthanc_id) VALUES (?, ?) ON CONFLICT DO NOTHING",
        studyUid, orthancId);
  }

  public void removeImage(String studyUid, String orthancId) {
    jdbc.update("DELETE FROM remote_copy_images WHERE study_instance_uid = ? AND orthanc_id = ?", studyUid, orthancId);
  }

  public void completed(String studyUid) {
    jdbc.update("UPDATE remote_copies SET complete = TRUE, last_opened_at = ? WHERE study_instance_uid = ?",
        Timestamp.from(Instant.now()), studyUid);
  }

  public Optional<Copy> find(String studyUid) {
    return jdbc.query("SELECT node, complete FROM remote_copies WHERE study_instance_uid = ?",
        (row, n) -> new Copy(row.getString("node"), row.getBoolean("complete")), studyUid).stream().findFirst();
  }

  /** Notes that the study is in use. Writes only when the last note is older than {@code notedBefore}. */
  public void opened(String studyUid, Instant now, Instant notedBefore) {
    jdbc.update("UPDATE remote_copies SET last_opened_at = ? WHERE study_instance_uid = ? AND last_opened_at < ?",
        Timestamp.from(now), studyUid, Timestamp.from(notedBefore));
  }

  /** Studies not opened since {@code cutoff} that still have images brought from elsewhere. */
  public List<String> unusedSince(Instant cutoff) {
    return jdbc.queryForList("SELECT c.study_instance_uid FROM remote_copies c WHERE c.last_opened_at < ? AND EXISTS "
        + "(SELECT 1 FROM remote_copy_images i WHERE i.study_instance_uid = c.study_instance_uid)",
        String.class, Timestamp.from(cutoff));
  }

  /** Marks the copy incomplete before its images go; false when it was opened after all. */
  public boolean release(String studyUid, Instant cutoff) {
    return jdbc.update("UPDATE remote_copies SET complete = FALSE WHERE study_instance_uid = ? AND last_opened_at < ?",
        studyUid, Timestamp.from(cutoff)) == 1;
  }

  public List<String> images(String studyUid) {
    return jdbc.queryForList("SELECT orthanc_id FROM remote_copy_images WHERE study_instance_uid = ?",
        String.class, studyUid);
  }
}
