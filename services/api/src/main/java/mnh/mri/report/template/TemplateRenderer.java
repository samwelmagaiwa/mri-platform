package mnh.mri.report.template;

import java.util.List;
import java.util.stream.Collectors;

/**
 * Flattens structured sections into the legacy single-text {@code body}: "TITLE:" then the text,
 * blocks separated by a blank line. Must match the SQL that backfills the seeded templates (V39).
 */
public final class TemplateRenderer {

  private TemplateRenderer() {}

  public static String render(List<TemplateSection> sections) {
    return sections.stream()
        .map(s -> s.text().isBlank() ? s.title() + ":" : s.title() + ":\n" + s.text())
        .collect(Collectors.joining("\n\n"));
  }
}
