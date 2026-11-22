package mnh.mri.study.dto;

import jakarta.validation.constraints.NotBlank;

public record ScanStartedRequest(
    @NotBlank String accessionNumber,
    @NotBlank String modality
) {}
