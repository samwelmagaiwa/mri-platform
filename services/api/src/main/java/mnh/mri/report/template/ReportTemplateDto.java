package mnh.mri.report.template;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** {@code sections} and {@code systemDefault} are additive: older clients ignore them and keep using {@code body}. */
public record ReportTemplateDto(
    UUID id,
    String name,
    String modality,
    String body,
    List<TemplateSection> sections,
    boolean systemDefault,
    Instant createdAt,
    Instant updatedAt) {

  public static ReportTemplateDto from(ReportTemplate t) {
    return new ReportTemplateDto(t.getId(), t.getName(), t.getModality(), t.getBody(),
        t.getSections(), t.isSystemDefault(), t.getCreatedAt(), t.getUpdatedAt());
  }
}
