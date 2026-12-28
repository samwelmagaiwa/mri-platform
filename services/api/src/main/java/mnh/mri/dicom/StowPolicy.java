package mnh.mri.dicom;

import java.util.Collection;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.security.core.GrantedAuthority;

/**
 * Who may write DICOM through the DICOMweb proxy with a login (JWT) session, and what a write may
 * look like. Writes are STOW-RS only: the viewer stores its annotations (Structured Report) and key
 * images (Key Object Selection) for the exam it has open. Personal DICOMweb tokens (3D Slicer) are
 * governed by {@code DicomWebTokenGrant#permits} instead and are not affected.
 */
final class StowPolicy {

  /** Roles that read exams and may also store reading data; clinicians are read-only. */
  static final Set<String> WRITE_ROLES =
      Set.of("ROLE_ADMIN", "ROLE_RADIOLOGIST", "ROLE_RADIOLOGY_HOD", "ROLE_TECHNICIAN");

  /** Largest STOW-RS request accepted from a login session (an SR/KO is a few kilobytes). */
  static final long MAX_BYTES = 64L * 1024 * 1024;

  /** STOW-RS into one named study: {@code /studies/{StudyInstanceUID}}. */
  private static final Pattern STUDY_PATH = Pattern.compile("^/studies/([0-9]+(\\.[0-9]+)*)/?$");

  private StowPolicy() {}

  /** The study a STOW-RS path targets, or null when the path is anything else. */
  static String studyUid(String path) {
    var m = STUDY_PATH.matcher(path == null ? "" : path);
    return m.matches() && m.group(1).length() <= 64 ? m.group(1) : null;
  }

  static boolean mayWrite(Collection<? extends GrantedAuthority> authorities) {
    return authorities != null && authorities.stream().anyMatch(a -> WRITE_ROLES.contains(a.getAuthority()));
  }

  /** STOW-RS bodies are {@code multipart/related}. */
  static boolean isMultipartRelated(String contentType) {
    return contentType != null && contentType.toLowerCase(Locale.ROOT).startsWith("multipart/related");
  }
}
