package mnh.mri.report.template;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record ReportPhraseSaveRequest(
    @NotBlank @Pattern(regexp = "[a-z0-9_-]{2,30}", message = "shortcut: 2-30 of a-z, 0-9, _ or -") String shortcut,
    @NotBlank @Size(max = 2000) String text,
    @Size(max = 20) String modality,
    @Size(max = 60) String region) {}
