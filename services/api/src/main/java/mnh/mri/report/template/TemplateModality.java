package mnh.mri.report.template;

import java.util.Locale;
import java.util.Set;

/**
 * Modality codes a template or phrase can be tied to. Templates use the clinical grouping "XR" for
 * plain radiography; the DICOM codes CR/DX/DR that scanners send map onto it when matching.
 */
public final class TemplateModality {

  public static final Set<String> ALLOWED =
      Set.of("CT", "MR", "XR", "US", "CR", "DX", "MG", "NM", "PT", "XA", "RF");

  private TemplateModality() {}

  /** Upper-cases and trims; {@code null} for a blank value (= every modality). */
  public static String normalise(String raw) {
    if (raw == null || raw.isBlank()) return null;
    return raw.trim().toUpperCase(Locale.ROOT);
  }

  public static boolean isAllowed(String normalised) {
    return normalised == null || ALLOWED.contains(normalised);
  }

  /** The template modality an exam's DICOM modality is served by (CR/DX/DR → XR). */
  public static String forExam(String dicomModality) {
    String m = normalise(dicomModality);
    if (m == null) return null;
    return switch (m) {
      case "CR", "DX", "DR" -> "XR";
      default -> m;
    };
  }
}
