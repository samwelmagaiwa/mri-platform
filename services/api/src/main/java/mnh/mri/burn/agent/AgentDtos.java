package mnh.mri.burn.agent;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import mnh.mri.burn.DiscMedia;
import mnh.mri.burn.agent.BurnAgentHub.FileEntry;
import mnh.mri.burn.agent.BurnAgentHub.Phase;
import mnh.mri.burn.device.MediaState;

/** Bodies exchanged with the Windows burn agent (scripts/burn-agent). */
public final class AgentDtos {

  private AgentDtos() {}

  @Schema(description = "Burn station poll")
  public record AgentHello(
      @Schema(description = "Agent version") @Size(max = 40) String agentVersion,
      @Schema(description = "CD/DVD recorder found on the PC; null when there is none")
      @Size(max = 200) String recorder,
      @Schema(description = "true when the agent runs its built-in test drive (no physical disc)")
      boolean testDrive) {}

  @Schema(description = "A disc for the station to burn")
  public record AgentTaskDto(
      UUID jobId,
      String volumeId,
      DiscMedia media,
      @Schema(description = "CD or DVD, for the operator prompt") String mediaWord,
      @Schema(description = "Space needed on the disc, bytes") long neededBytes,
      @Schema(description = "Sum of file sizes, bytes") long contentBytes,
      @Schema(description = "Relative URL of the disc contents as a ZIP") String downloadPath,
      @Schema(description = "Every file with its SHA-256, to check the download and the read-back")
      List<FileEntry> files,
      @Schema(description = "The job was cancelled: stop and report CANCELLED") boolean cancel) {}

  @Schema(description = "What the loaded disc looks like")
  public record AgentMedia(boolean present, boolean blank, long freeBytes, @Size(max = 40) String type) {

    MediaState toState() {
      return new MediaState(present, blank, Math.max(0, freeBytes), type);
    }
  }

  @Schema(description = "Station progress report")
  public record AgentReport(
      @Schema(description = "DOWNLOADING, NEED_DISC, WRITING, VERIFYING, DONE, FAILED or CANCELLED")
      @NotNull Phase phase,
      @Schema(description = "0..1 within the phase") double fraction,
      @Schema(description = "Plain-language detail (failures)") @Size(max = 2000) String message,
      @Valid AgentMedia media) {}

  @Schema(description = "What the station should do next")
  public record AgentInstruction(
      @Schema(description = "Stop: the job was cancelled or has ended") boolean cancel,
      @Schema(description = "The operator says the disc is in: check the drive now") boolean recheck) {}
}
