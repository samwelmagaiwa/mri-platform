package mnh.mri.dicomnode.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Study search on a remote PACS. At least one criterion is required so a search can never
 * pull a remote archive's whole patient list. {@code *} and {@code ?} are DICOM wildcards.
 */
@Schema(description = "Search criteria for a remote PACS (at least one)")
public record RemoteStudyQuery(
    @Size(max = 64) @Pattern(regexp = "[^\\\\]*", message = "no backslash") String patientId,
    @Size(max = 64) @Pattern(regexp = "[^\\\\]*", message = "no backslash")
        @Schema(example = "JUMA*") String patientName,
    @Size(max = 16) @Pattern(regexp = "[^\\\\]*", message = "no backslash") String accessionNumber,
    @Pattern(regexp = "^$|^\\d{8}(-\\d{8})?$|^-\\d{8}$|^\\d{8}-$", message = "yyyyMMdd or a range yyyyMMdd-yyyyMMdd")
        @Schema(example = "20261101-20261120") String studyDate,
    @Size(max = 16) @Pattern(regexp = "^[A-Z]*$", message = "modality code, e.g. MR") String modality) {

  public boolean isEmpty() {
    return blank(patientId) && blank(patientName) && blank(accessionNumber) && blank(studyDate)
        && blank(modality);
  }

  private static boolean blank(String s) {
    return s == null || s.isBlank() || s.replace("*", "").isBlank();
  }
}
