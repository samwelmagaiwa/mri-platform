package mnh.mri.backup;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

/**
 * What the server's backup agent does on its own, and how long it keeps the results. Saved by an administrator and
 * read by {@code scripts/backup_agent.py}, whose defaults match {@link #defaults()} (both are tested against
 * {@code backup-defaults.json}).
 */
@Schema(description = "Automatic backup schedule and retention")
public record BackupConfig(
    @Schema(description = "Database (reports, worklist, users) and settings file") @NotNull @Valid Plan records,
    @Schema(description = "MRI images and their index") @NotNull @Valid Plan images,
    @Schema(description = "Remove database and index copies older than this", example = "365")
    @Min(30) @Max(3650) int keepDays,
    @Schema(description = "...but always keep this many newest", example = "6")
    @Min(3) @Max(500) int keepCount) {

  public enum Frequency { DAILY, WEEKLY, MONTHLY }

  /**
   * @param weekday  1 (Monday) to 7, used when weekly
   * @param monthDay 1 to 28, used when monthly, so every month has the day
   */
  public record Plan(
      boolean enabled,
      @NotNull Frequency frequency,
      @Schema(description = "Server time, 24 hour", example = "02:00")
      @NotNull @Pattern(regexp = "^([01]\\d|2[0-3]):[0-5]\\d$", message = "use a time such as 02:00") String time,
      @Min(1) @Max(7) int weekday,
      @Min(1) @Max(28) int monthDay) {}

  public static BackupConfig defaults() {
    return new BackupConfig(
        new Plan(true, Frequency.MONTHLY, "02:00", 7, 1),
        new Plan(true, Frequency.MONTHLY, "03:00", 7, 1),
        365, 6);
  }
}
