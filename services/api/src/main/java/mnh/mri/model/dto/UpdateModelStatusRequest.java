package mnh.mri.model.dto;

import jakarta.validation.constraints.NotBlank;

public record UpdateModelStatusRequest(
    @NotBlank String status
) {}
