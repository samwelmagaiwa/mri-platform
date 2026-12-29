package mnh.mri.backup;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

/** What the backup agent last reported. The agent is the only writer; the API passes it on. */
@Schema(description = "What the server's backup service last reported")
public record BackupStatus(
    OffsetDateTime agentSeenAt,
    @Schema(description = "A public key is installed on the server, so copies are encrypted") Boolean encrypted,
    @Schema(example = "Africa/Dar_es_Salaam") String timeZone,
    @Schema(description = "The newest manual request the agent has taken") String lastRequestId,
    Running running,
    @Schema(description = "Keyed by 'records' and 'images'") Map<String, PlanState> plans,
    @Schema(description = "Newest first") List<Run> runs,
    Long freeBytes,
    @Schema(description = "When another machine last fetched the copies; null if none ever has")
    OffsetDateTime offsiteFetchedAt) {

  public BackupStatus {
    encrypted = Boolean.TRUE.equals(encrypted);
    plans = plans == null ? Map.of() : Map.copyOf(plans);
    runs = runs == null ? List.of() : List.copyOf(runs);
  }

  public record Running(String what, OffsetDateTime startedAt) {}

  public record PlanState(OffsetDateTime nextRunAt, OffsetDateTime lastSuccessAt) {}

  public record Run(
      String id,
      @Schema(description = "records or images") String what,
      @Schema(description = "SCHEDULED or MANUAL") String trigger,
      String requestedBy,
      OffsetDateTime startedAt,
      OffsetDateTime finishedAt,
      @Schema(description = "SUCCEEDED or FAILED") String status,
      Long sizeBytes,
      String message) {}

  static BackupStatus none() {
    return new BackupStatus(null, null, null, null, null, null, null, null, null);
  }
}
