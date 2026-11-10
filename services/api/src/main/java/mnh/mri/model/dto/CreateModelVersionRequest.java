package mnh.mri.model.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CreateModelVersionRequest(
    @NotBlank @Size(max = 100) String name,
    @NotBlank @Size(max = 50)  String version,
    String description
) {}
