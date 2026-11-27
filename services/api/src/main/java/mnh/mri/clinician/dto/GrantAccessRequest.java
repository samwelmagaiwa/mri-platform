package mnh.mri.clinician.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;

public record GrantAccessRequest(@NotNull UUID clinicianId, @NotBlank String patientId) {}
