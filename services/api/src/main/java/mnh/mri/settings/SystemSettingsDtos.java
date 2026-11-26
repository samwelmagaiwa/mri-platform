package mnh.mri.settings;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.Map;

public final class SystemSettingsDtos {

  private SystemSettingsDtos() {}

  @Schema(description = "One hospital policy setting as shown on the System Settings page")
  public record SettingDto(
      @Schema(example = "CRITICAL_ACK_MINUTES") String key,
      @Schema(example = "CRITICAL") String category,
      @Schema(example = "Critical results") String categoryLabel,
      @Schema(example = "Critical: acknowledge within") String label,
      String description,
      @Schema(description = "TEXT, MINUTES, HOURS, DAYS or EMAIL_LIST") String type,
      @Schema(example = "minutes") String unit,
      @Schema(description = "Current value (saved by an admin, or the default)", example = "60") String value,
      @Schema(description = "Default from .env / application.yml", example = "60") String defaultValue,
      @Schema(description = "An admin has changed it from the default") boolean customised,
      @Schema(description = "Smallest number, or shortest text / fewest addresses") int min,
      @Schema(description = "Largest number, or longest text / most addresses") int max,
      Instant updatedAt,
      @Schema(description = "Username of the admin who last changed it") String updatedBy) {}

  @Schema(description = "Changed settings by key. A null value resets the setting to its default.")
  public record UpdateSettingsRequest(Map<String, String> values) {}
}
