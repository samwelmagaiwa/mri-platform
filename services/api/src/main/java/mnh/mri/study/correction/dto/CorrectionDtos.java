package mnh.mri.study.correction.dto;

import com.fasterxml.jackson.annotation.JsonRawValue;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Past;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import mnh.mri.study.correction.StudyCorrection;

/** Request and response types for patient / study corrections. */
public final class CorrectionDtos {

  private CorrectionDtos() {}

  @Schema(description = "Correct the patient on every image of a study")
  public record CorrectPatientRequest(
      @NotBlank @Size(max = 64) String patientId,
      @NotBlank @Size(max = 100) String familyName,
      @Size(max = 100) String givenName,
      @Past LocalDate birthDate,
      @Pattern(regexp = "[MFO]", message = "must be M, F or O") String sex,
      @NotBlank @Size(min = 10, max = 500) @Schema(description = "Why (kept in the correction history)") String reason) {}

  @Schema(description = "Move all series of another study into this one")
  public record MergeRequest(
      @NotNull UUID sourceStudyId,
      @NotBlank @Size(min = 10, max = 500) String reason) {}

  @Schema(description = "Move some series of this study into a new study")
  public record SplitRequest(
      @NotEmpty List<UUID> seriesIds,
      @NotBlank @Size(min = 10, max = 500) String reason) {}

  public record CorrectionResult(UUID studyId, UUID relatedStudyId, String orthancStudyId, String message) {}

  public record CorrectionDto(
      UUID id,
      UUID studyId,
      UUID relatedStudyId,
      StudyCorrection.Action action,
      String outcome,
      @JsonRawValue String beforeValues,
      @JsonRawValue String afterValues,
      String reason,
      String errorMessage,
      UUID performedBy,
      Instant performedAt) {

    public static CorrectionDto from(StudyCorrection c) {
      return new CorrectionDto(c.getId(), c.getStudyId(), c.getRelatedStudyId(), c.getAction(),
          c.getOutcome(), c.getBeforeValues(), c.getAfterValues(), c.getReason(), c.getErrorMessage(),
          c.getPerformedBy(), c.getPerformedAt());
    }
  }
}
