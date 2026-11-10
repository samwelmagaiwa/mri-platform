package mnh.mri.analysis.dto;

import jakarta.validation.constraints.NotBlank;

public record ReviewRegionRequest(
    @NotBlank String decision,
    String editedGeometry
) {}
