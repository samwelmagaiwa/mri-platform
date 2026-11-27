package mnh.mri.mwl.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Past;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import mnh.mri.study.entity.StudyPriority;

@Schema(description = "Book an examination on the scanner worklist")
public record CreateWorklistEntryRequest(
    @NotBlank @Size(max = 64) @Schema(example = "MNH-000123") String patientId,
    @NotBlank @Size(max = 100) @Schema(example = "JUMA") String familyName,
    @Size(max = 100) @Schema(example = "ASHA") String givenName,
    @Past LocalDate birthDate,
    @Pattern(regexp = "[MFO]", message = "must be M, F or O") String sex,
    @NotBlank @Size(max = 16) @Schema(example = "MR") String modality,
    @Size(max = 16) @Schema(description = "Scanner AE title; empty = any scanner of the modality")
        String stationAet,
    @Schema(description = "When the exam is planned; defaults to now") Instant scheduledStart,
    @NotBlank @Size(max = 255) @Schema(example = "MRI brain with contrast") String procedureDescription,
    @Size(max = 255) String referringPhysician,
    StudyPriority priority) {}
