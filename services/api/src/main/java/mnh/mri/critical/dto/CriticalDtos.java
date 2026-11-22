package mnh.mri.critical.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import mnh.mri.critical.entity.CriticalSeverity;
import mnh.mri.critical.entity.CriticalStatus;

public final class CriticalDtos {

  private CriticalDtos() {}

  @Schema(description = "Flag a critical result for the referring clinician")
  public record FlagRequest(
      @NotNull CriticalSeverity severity,
      @NotBlank @Size(max = 2000) @Schema(example = "Large right tension pneumothorax with mediastinal shift")
          String finding,
      @NotBlank @Size(max = 255) @Schema(example = "Dr. Asha Juma (Emergency)") String recipientName,
      @Email @Size(max = 255) String recipientEmail,
      @Size(max = 40) @Pattern(regexp = "^$|^[+0-9 ()-]{6,40}$", message = "phone number") String recipientPhone) {}

  @Schema(description = "Document that the result was communicated by phone or in person")
  public record VerbalAckRequest(
      @NotBlank @Size(max = 255) @Schema(description = "Clinician who received the result") String receivedBy,
      @AssertTrue(message = "the clinician must have read the finding back")
          @Schema(description = "Clinician read the finding back (required)") boolean readBackConfirmed,
      @Size(max = 1000) String notes) {}

  public record CancelRequest(@NotBlank @Size(min = 10, max = 500) String reason) {}

  @Schema(description = "Acknowledgement through the emailed link")
  public record LinkAckRequest(
      @NotBlank @Size(min = 20, max = 200) String token,
      @NotBlank @Size(max = 255) @Schema(description = "Name of the clinician acknowledging") String acknowledgedBy) {}

  public record EventDto(String type, String detail, UUID actorUserId, String actorName, Instant at) {}

  public record CriticalResultDto(
      UUID id,
      UUID studyId,
      String accessionNumber,
      String patientId,
      String patientName,
      CriticalSeverity severity,
      String finding,
      String recipientName,
      String recipientEmail,
      String recipientPhone,
      CriticalStatus status,
      UUID flaggedBy,
      Instant flaggedAt,
      Instant ackDueAt,
      boolean overdue,
      Instant acknowledgedAt,
      String acknowledgedByName,
      String acknowledgedMethod,
      int escalationLevel,
      String cancelReason,
      List<EventDto> events) {}

  /** Result of flagging: whether the clinician was actually notified. */
  public record FlagResult(CriticalResultDto result, boolean notified, String notificationDetail) {}

  /** What the clinician sees on the acknowledgement page (opened from the emailed link). */
  public record LinkView(
      CriticalSeverity severity,
      String finding,
      String accessionNumber,
      String patientId,
      String patientName,
      Instant flaggedAt,
      Instant ackDueAt,
      CriticalStatus status,
      Instant acknowledgedAt,
      String acknowledgedByName) {}

  public record Summary(long open, long overdue) {}
}
