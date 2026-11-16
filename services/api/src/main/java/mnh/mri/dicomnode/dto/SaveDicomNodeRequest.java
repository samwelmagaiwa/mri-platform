package mnh.mri.dicomnode.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record SaveDicomNodeRequest(
    @NotBlank @Size(max = 64)
    @Pattern(regexp = "^[A-Za-z0-9_-]+$", message = "Name may only contain letters, digits, hyphens and underscores")
    String name,

    @NotBlank @Size(max = 16)
    String aet,

    @NotBlank @Size(max = 255)
    String host,

    @Min(1) @Max(65535)
    int port,

    String manufacturer,

    @NotBlank
    String nodeType
) {}
