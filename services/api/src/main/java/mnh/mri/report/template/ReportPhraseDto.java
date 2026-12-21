package mnh.mri.report.template;

import java.time.Instant;
import java.util.UUID;

public record ReportPhraseDto(
    UUID id, String shortcut, String text, String modality, String region, Instant updatedAt) {

  public static ReportPhraseDto from(ReportPhrase p) {
    return new ReportPhraseDto(p.getId(), p.getShortcut(), p.getText(), p.getModality(), p.getRegion(),
        p.getUpdatedAt());
  }
}
