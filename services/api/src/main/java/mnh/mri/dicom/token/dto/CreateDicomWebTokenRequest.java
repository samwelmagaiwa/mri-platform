package mnh.mri.dicom.token.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

@Schema(description = "Create a personal DICOMweb token for a desktop viewer such as 3D Slicer")
public record CreateDicomWebTokenRequest(
    @Schema(description = "Label to recognise the token, e.g. the workstation name",
        example = "Neuro workstation 2")
    @NotBlank @Size(max = 60) String name,

    @Schema(description = "Days until the token expires (1–90)", example = "30")
    @Min(1) @Max(90) int expiresInDays) {}
