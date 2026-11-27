package mnh.mri.dicom.token;

import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What an authenticated DICOMweb token may do. Built by {@link DicomWebTokenService}
 * from the token row and the owner's current roles.
 *
 * @param studyUid   set for launch tokens, which are read-only and limited to one study
 * @param seriesUids for launch tokens: the only series of that study it may read
 *                   (empty = every series)
 */
public record DicomWebTokenGrant(
    UUID tokenId,
    UUID userId,
    List<String> roles,
    String studyUid,
    Set<String> seriesUids,
    Instant lastUsedAt) {

  public DicomWebTokenGrant {
    seriesUids = seriesUids == null ? Set.of() : Set.copyOf(seriesUids);
  }

  /** Study-level DICOMweb path: {@code /studies/{StudyInstanceUID}[/...]}. */
  private static final Pattern STUDY_PATH = Pattern.compile("^/studies/([0-9.]+)(/.*)?$");

  /** Series list of a study (QIDO-RS): {@code /studies/{uid}/series}. */
  private static final Pattern SERIES_LIST = Pattern.compile("^/studies/[0-9.]+/series/?$");

  /** Anything inside one series: {@code /studies/{uid}/series/{seriesUid}[/...]}. */
  private static final Pattern SERIES_PATH = Pattern.compile("^/studies/[0-9.]+/series/([0-9.]+)(/.*)?$");

  /** STOW-RS targets: {@code /studies} or {@code /studies/{StudyInstanceUID}}. */
  private static final Pattern STOW_PATH = Pattern.compile("^/studies(/[0-9.]+)?$");

  /**
   * Whether this token may call {@code method} on {@code path}, the part of the
   * request URI after {@code /api/v1/dicomweb}.
   *
   * <ul>
   *   <li>Launch token: GET inside its own study only; when series-scoped, only the
   *       series list (filtered by the proxy) and its own series.
   *   <li>Personal token: any GET (QIDO-RS / WADO-RS), and POST to {@code /studies}
   *       or {@code /studies/{uid}} (STOW-RS, e.g. a segmentation edited in Slicer).
   * </ul>
   */
  public boolean permits(String method, String path) {
    boolean read = "GET".equals(method) || "HEAD".equals(method);
    if (studyUid != null) {
      if (!read || !studyUid.equals(studyUidOf(path))) {
        return false;
      }
      if (seriesUids.isEmpty()) {
        return true;
      }
      if (SERIES_LIST.matcher(path).matches()) {
        return true;
      }
      Matcher m = SERIES_PATH.matcher(path);
      return m.matches() && seriesUids.contains(m.group(1));
    }
    if (read) {
      return true;
    }
    return "POST".equals(method) && STOW_PATH.matcher(path).matches();
  }

  /** True when the proxy must drop other series from a QIDO series list for this token. */
  public boolean filtersSeriesList(String path) {
    return !seriesUids.isEmpty() && SERIES_LIST.matcher(path).matches();
  }

  /** The StudyInstanceUID addressed by a study-level path, or {@code null}. */
  public static String studyUidOf(String path) {
    Matcher m = STUDY_PATH.matcher(path);
    return m.matches() ? m.group(1) : null;
  }
}
