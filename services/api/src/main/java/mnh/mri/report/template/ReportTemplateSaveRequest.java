package mnh.mri.report.template;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Size;
import jakarta.validation.constraints.NotBlank;
import java.util.List;

/**
 * Either a structured template ({@code sections}; {@code body} is then derived and any supplied
 * value ignored) or a legacy flat one ({@code body} only). Cross-field rules are enforced in
 * {@link ReportTemplateService}.
 */
public record ReportTemplateSaveRequest(
    @NotBlank @Size(max = 120) String name,
    @Size(max = 20) String modality,
    @Size(max = ReportTemplateService.MAX_BODY) String body,
    @Size(max = ReportTemplateService.MAX_SECTIONS) List<@Valid TemplateSection> sections) {}
