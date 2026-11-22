package mnh.mri.dicom.token.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;

@Schema(description = "Open one study — or only some of its series — in 3D Slicer")
public record SlicerLaunchRequest(
    @Schema(description = "Platform study id") @NotNull UUID studyId,
    @Schema(description = "Optional: only these SeriesInstanceUIDs (e.g. the analysed series and the "
        + "AI segmentation). Omit to send the whole study.")
    @Size(max = 20) List<@Pattern(regexp = "[0-9.]{1,64}") String> seriesUids) {}
