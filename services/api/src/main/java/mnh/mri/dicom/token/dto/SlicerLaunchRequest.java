package mnh.mri.dicom.token.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import java.util.UUID;

@Schema(description = "Open one study in 3D Slicer")
public record SlicerLaunchRequest(
    @Schema(description = "Platform study id") @NotNull UUID studyId) {}
