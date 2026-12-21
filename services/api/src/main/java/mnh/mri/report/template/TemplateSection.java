package mnh.mri.report.template;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** One section of a structured template, stored as an element of {@code report_templates.sections}. */
public record TemplateSection(
    @NotBlank @Pattern(regexp = "[a-z0-9_]{1,40}", message = "key: 1-40 of a-z, 0-9, _") String key,
    @NotBlank @Size(max = 80) String title,
    @NotNull SectionKind kind,
    @NotNull @Size(max = TemplateSection.MAX_TEXT) String text) {

  public static final int MAX_TEXT = 4000;
}
