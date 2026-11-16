package mnh.mri.report.template;

import java.time.Instant;
import java.util.UUID;

public record ReportTemplateDto(
    UUID id,
    String name,
    String modality,
    String body,
    Instant createdAt,
    Instant updatedAt) {

  public static ReportTemplateDto from(ReportTemplate t) {
    return new ReportTemplateDto(t.getId(), t.getName(), t.getModality(), t.getBody(),
        t.getCreatedAt(), t.getUpdatedAt());
  }
}
