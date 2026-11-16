package mnh.mri.dicom.token;

import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What an authenticated DICOMweb token may do. Built by {@link DicomWebTokenService}
 * from the token row and the owner's current roles.
 *
 * @param studyUid set for launch tokens, which are read-only and limited to one study
 */
public record DicomWebTokenGrant(
    UUID tokenId, UUID userId, List<String> roles, String studyUid, Instant lastUsedAt) {

  /** Study-level DICOMweb path: {@code /studies/{StudyInstanceUID}[/...]}. */
  private static final Pattern STUDY_PATH = Pattern.compile("^/studies/([0-9.]+)(/.*)?$");

  /** STOW-RS targets: {@code /studies} or {@code /studies/{StudyInstanceUID}}. */
  private static final Pattern STOW_PATH = Pattern.compile("^/studies(/[0-9.]+)?$");

  /**
   * Whether this token may call {@code method} on {@code path}, the part of the
   * request URI after {@code /api/v1/dicomweb}.
   *
   * <ul>
   *   <li>Launch token: GET inside its own study only.
   *   <li>Personal token: any GET (QIDO-RS / WADO-RS), and POST to {@code /studies}
   *       or {@code /studies/{uid}} (STOW-RS, e.g. a segmentation edited in Slicer).
   * </ul>
   */
  public boolean permits(String method, String path) {
    boolean read = "GET".equals(method) || "HEAD".equals(method);
    if (studyUid != null) {
      return read && studyUid.equals(studyUidOf(path));
    }
    if (read) {
      return true;
    }
    return "POST".equals(method) && STOW_PATH.matcher(path).matches();
  }

  /** The StudyInstanceUID addressed by a study-level path, or {@code null}. */
  public static String studyUidOf(String path) {
    Matcher m = STUDY_PATH.matcher(path);
    return m.matches() ? m.group(1) : null;
  }
}
