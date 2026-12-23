package mnh.mri.clinician.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.util.UUID;

/** A patient ID is a DICOM LO value: at most 64 characters. */
public record GrantAccessRequest(@NotNull UUID clinicianId, @NotBlank @Size(max = 64) String patientId) {}
