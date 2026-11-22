package mnh.mri.report.verify;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import mnh.mri.report.entity.Report;

/**
 * Verification code printed on a signed report (and encoded in its QR code).
 *
 * <p>It is a SHA-256 digest of the signed content — findings, impression, signing time
 * and report id — shortened to 16 hex digits ({@code 1A2B-3C4D-5E6F-7A8B}). A signed
 * report cannot be edited (database trigger, V3), so the code stays stable; a printout
 * whose text was altered, or a code copied onto another report, does not match.
 * Addenda are appended after signing and are reported separately on the verify page.
 */
public final class ReportFingerprint {

  private ReportFingerprint() {}

  /** The grouped verification code, or {@code null} for a report that is not signed. */
  public static String of(Report report) {
    if (report.getSignedAt() == null) {
      return null;
    }
    String material = String.join("\n",
        "mnh-report-v1",
        report.getId().toString(),
        Long.toString(report.getSignedAt().toEpochMilli()),
        nullToEmpty(report.getContent()),
        nullToEmpty(report.getImpression()));
    String hex = sha256Hex(material).substring(0, 16).toUpperCase(Locale.ROOT);
    return hex.substring(0, 4) + "-" + hex.substring(4, 8) + "-" + hex.substring(8, 12) + "-" + hex.substring(12);
  }

  /** Compares a user-typed code with the expected one, ignoring case, spaces and dashes. */
  public static boolean matches(String expected, String supplied) {
    if (expected == null || supplied == null) {
      return false;
    }
    String a = normalise(expected);
    String b = normalise(supplied);
    return MessageDigest.isEqual(a.getBytes(StandardCharsets.US_ASCII), b.getBytes(StandardCharsets.US_ASCII));
  }

  private static String normalise(String code) {
    return code.replaceAll("[^0-9A-Za-z]", "").toUpperCase(Locale.ROOT);
  }

  private static String nullToEmpty(String s) {
    return s == null ? "" : s;
  }

  private static String sha256Hex(String value) {
    try {
      return HexFormat.of().formatHex(
          MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 not available", e);
    }
  }
}
