package mnh.mri.dicom;

import java.util.Map;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Finds the one study a DICOMweb request is about, so the proxy can check it against the signed-in doctor's patients.
 *
 * <p>A request is "about one study" when its path is {@code /studies/<uid>[/...]}, or it is the study search
 * {@code /studies?StudyInstanceUID=<uid>} with exactly one plain UID. Everything else (searches across studies,
 * series or instances, several UIDs, wildcards, odd spellings) has no single study and is refused for doctors.
 */
public final class DicomWebScope {

  /** A DICOM UID: digits and dots, at most 64 characters. */
  private static final Pattern UID = Pattern.compile("[0-9]+(?:\\.[0-9]+)*");
  /** /studies/<uid> then plain path segments only (letters, digits, dot, dash, underscore, comma for frame lists): no escapes. */
  private static final Pattern STUDY_PATH = Pattern.compile("^/studies/([^/]+)((?:/[A-Za-z0-9._,-]+)*)/?$");

  private DicomWebScope() {}

  /**
   * @param path       the request path after {@code /api/v1/dicomweb}, e.g. {@code /studies/1.2.3/series}
   * @param parameters the decoded query parameters
   * @return the study UID, or empty when the request does not name exactly one valid study
   */
  public static Optional<String> singleStudyUid(String path, Map<String, String[]> parameters) {
    if (path == null) {
      return Optional.empty();
    }
    Matcher m = STUDY_PATH.matcher(path);
    if (m.matches()) {
      for (String segment : m.group(2).split("/")) {
        if (segment.equals(".") || segment.equals("..")) {
          return Optional.empty();
        }
      }
      return validUid(m.group(1));
    }
    if (path.equals("/studies") || path.equals("/studies/")) {
      return uidFromSearch(parameters);
    }
    return Optional.empty();
  }

  private static Optional<String> uidFromSearch(Map<String, String[]> parameters) {
    String found = null;
    for (Map.Entry<String, String[]> e : parameters.entrySet()) {
      String key = e.getKey() == null ? "" : e.getKey().trim();
      // The attribute may be given by keyword or by tag, in any case: all spellings count as the same filter.
      if (!key.equalsIgnoreCase("StudyInstanceUID") && !key.equalsIgnoreCase("0020000D")) {
        continue;
      }
      String[] values = e.getValue();
      if (found != null || values == null || values.length != 1) {
        return Optional.empty(); // the filter given twice, or twice in one value list
      }
      found = values[0];
    }
    return found == null ? Optional.empty() : validUid(found);
  }

  private static Optional<String> validUid(String raw) {
    return raw != null && raw.length() <= 64 && UID.matcher(raw).matches() ? Optional.of(raw) : Optional.empty();
  }
}
