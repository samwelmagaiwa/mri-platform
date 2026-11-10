package mnh.mri.report.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record AddendumRequest(@NotBlank @Size(max = 10000) String content) {}
