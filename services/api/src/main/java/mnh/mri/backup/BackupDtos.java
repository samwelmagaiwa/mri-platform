package mnh.mri.backup;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import java.time.Instant;
import java.time.OffsetDateTime;

public final class BackupDtos {

  private BackupDtos() {}

  /** What a manual run covers. Stored and reported in lower case, as the agent reads it. */
  public enum Scope { RECORDS, IMAGES, ALL }

  @Schema(description = "Ask for a backup now")
  public record RunRequest(@NotNull Scope what) {}

  @Schema(description = "A manual run that the agent has not yet taken")
  public record PendingRun(String id, String what, String requestedBy, OffsetDateTime requestedAt) {}

  @Schema(description = "Everything the Backup screen shows")
  public record BackupView(
      BackupConfig config,
      @Schema(description = "False while the schedule is still the default") boolean customised,
      Instant updatedAt,
      String updatedBy,
      BackupStatus status,
      @Schema(description = "The backup service on the server has reported recently") boolean agentOnline,
      PendingRun pending) {}
}
