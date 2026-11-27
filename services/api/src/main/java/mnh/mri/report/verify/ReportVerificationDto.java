package mnh.mri.report.verify;

import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.time.LocalDate;

/**
 * Result of checking a printed report. Details are only filled in when the code
 * matches, so the endpoint reveals nothing about reports one cannot already read.
 */
@Schema(description = "Authenticity check of a printed or downloaded report")
public record ReportVerificationDto(
    @Schema(description = "VALID, CODE_MISMATCH, NOT_SIGNED or NOT_FOUND") Status status,
    String institution,
    @Schema(description = "Patient initials only, e.g. \"J.M.\"") String patientInitials,
    String modality,
    String studyDescription,
    LocalDate studyDate,
    String signedBy,
    Instant signedAt,
    @Schema(description = "Addenda added after signing; the printout should include them all")
    int addendaCount,
    Instant lastAddendumAt) {

  public enum Status { VALID, CODE_MISMATCH, NOT_SIGNED, NOT_FOUND }

  static ReportVerificationDto of(Status status) {
    return new ReportVerificationDto(status, null, null, null, null, null, null, null, 0, null);
  }
}
