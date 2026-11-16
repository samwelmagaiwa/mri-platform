package mnh.mri.report.template;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record ReportTemplateSaveRequest(
    @NotBlank @Size(max = 120) String name,
    String modality,
    @NotBlank String body) {}
