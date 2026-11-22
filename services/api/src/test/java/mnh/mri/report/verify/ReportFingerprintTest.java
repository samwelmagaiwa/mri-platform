package mnh.mri.report.verify;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.UUID;
import mnh.mri.report.entity.Report;
import org.junit.jupiter.api.Test;

class ReportFingerprintTest {

  private static Report signed(String content, String impression) {
    Report r = new Report();
    r.setId(UUID.fromString("7a1c2f9e-0000-4000-8000-000000000001"));
    r.setContent(content);
    r.setImpression(impression);
    r.setSignedAt(Instant.parse("2026-11-17T08:30:00Z"));
    return r;
  }

  @Test
  void codeIsGroupedSixteenHexDigitsAndStable() {
    String code = ReportFingerprint.of(signed("Normal brain.", "No abnormality."));
    assertThat(code).matches("[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}");
    assertThat(ReportFingerprint.of(signed("Normal brain.", "No abnormality."))).isEqualTo(code);
  }

  @Test
  void anyChangeToSignedTextChangesTheCode() {
    String original = ReportFingerprint.of(signed("Normal brain.", "No abnormality."));
    assertThat(ReportFingerprint.of(signed("Normal brain!", "No abnormality."))).isNotEqualTo(original);
    assertThat(ReportFingerprint.of(signed("Normal brain.", "Mass lesion."))).isNotEqualTo(original);
  }

  @Test
  void unsignedReportHasNoCode() {
    Report r = signed("x", "y");
    r.setSignedAt(null);
    assertThat(ReportFingerprint.of(r)).isNull();
  }

  @Test
  void matchingIgnoresCaseSpacesAndDashes() {
    assertThat(ReportFingerprint.matches("1A2B-3C4D-5E6F-7A8B", "1a2b 3c4d5e6f-7a8b")).isTrue();
    assertThat(ReportFingerprint.matches("1A2B-3C4D-5E6F-7A8B", "1A2B-3C4D-5E6F-7A8C")).isFalse();
    assertThat(ReportFingerprint.matches("1A2B-3C4D-5E6F-7A8B", null)).isFalse();
    assertThat(ReportFingerprint.matches(null, "1A2B")).isFalse();
  }

  @Test
  void initialsFromDicomPersonName() {
    assertThat(ReportVerificationService.initials("MWANGI^AMINA")).isEqualTo("A.M.");
    assertThat(ReportVerificationService.initials("DOE^JOHN PAUL")).isEqualTo("J.P.D.");
    assertThat(ReportVerificationService.initials("KASSIM")).isEqualTo("K.");
    assertThat(ReportVerificationService.initials("  ")).isNull();
    assertThat(ReportVerificationService.initials(null)).isNull();
  }
}
