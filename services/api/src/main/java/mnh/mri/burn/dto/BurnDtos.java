package mnh.mri.burn.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.burn.BurnJob;
import mnh.mri.burn.BurnStatus;
import mnh.mri.burn.DiscMedia;

/** Request and response bodies of the disc burning API. */
public final class BurnDtos {

  private BurnDtos() {}

  @Schema(description = "Burn a study to a disc in a configured drive")
  public record StartBurnRequest(
      @Schema(description = "Drive id from the plan's burner.drives", example = "/dev/sr0")
      @NotBlank @Size(max = 64) String drive,
      @Schema(description = "Disc loaded in the drive") @NotNull DiscMedia media,
      @Schema(description = "Confirms burning the images without the report when it is not signed yet. "
          + "Ignored when the report is signed (it is always included).")
      boolean withoutReport) {}

  @Schema(description = "Whether a burner is available and what the study needs")
  public record BurnPlanDto(
      UUID studyId,
      @Schema(description = "Estimated space on the disc, bytes") long estimatedBytes,
      int instanceCount,
      @Schema(description = "Smallest disc the study fits on; null when it is too large for any disc")
      DiscMedia recommendedMedia,
      List<MediaOptionDto> media,
      BurnerDto burner,
      ReportOnDiscDto report,
      @Schema(description = "Burn of this study still running, if any") BurnJobDto activeJob) {}

  @Schema(description = "Whether the radiology report will be on the disc")
  public record ReportOnDiscDto(
      @Schema(description = "NONE, DRAFT or SIGNED") String status,
      @Schema(description = "true when REPORT.PDF will be burned (report signed)") boolean included) {}

  public record MediaOptionDto(DiscMedia media, String label, long capacityBytes, boolean fits, String reason) {}

  public record BurnerDto(
      @Schema(description = "false when no burner is configured") boolean available,
      @Schema(description = "none, agent, xorriso or simulated") String mode,
      @Schema(description = "true when no physical disc is written") boolean simulated,
      @Schema(description = "Explanation for the operator, e.g. why burning is unavailable") String message,
      List<DriveDto> drives) {}

  public record DriveDto(
      String id,
      @Schema(description = "Another burn is using the drive") boolean busy,
      @Schema(description = "The drive can take a burn now (a burn station may be offline)") boolean ready,
      @Schema(description = "Why it is not ready, or what it is (recorder name)") String detail) {}

  @Schema(description = "A burn job and its progress")
  public record BurnJobDto(
      UUID id,
      UUID studyId,
      String drive,
      DiscMedia media,
      BurnStatus status,
      @Schema(description = "Stage shown to the operator; simulated jobs say so") String stageLabel,
      @Schema(description = "What the operator must do while WAITING_FOR_DISC") String prompt,
      @Schema(description = "Overall progress 0-100") int progress,
      boolean active,
      boolean simulated,
      boolean cancelRequested,
      @Schema(description = "REPORT.PDF is on the disc (known after PREPARING)") boolean reportIncluded,
      boolean withoutReportConfirmed,
      String volumeId,
      @Schema(description = "Space used on the disc, bytes (known after PREPARING)") Long discBytes,
      Integer fileCount,
      @Schema(description = "Why the job failed or was cancelled") String errorMessage,
      Instant createdAt,
      Instant finishedAt) {

    public static BurnJobDto from(BurnJob j) {
      return new BurnJobDto(j.getId(), j.getStudyId(), j.getDrive(), j.getMedia(), j.getStatus(),
          j.getStatus().label(j.isSimulated()), j.getOperatorPrompt(), j.getProgress(), j.getStatus().isActive(),
          j.isSimulated(),
          j.isCancelRequested(), j.isReportIncluded(), j.isWithoutReportConfirmed(), j.getVolumeId(),
          j.getDiscBytes(), j.getFileCount(), j.getErrorMessage(), j.getCreatedAt(), j.getFinishedAt());
    }
  }
}
