package mnh.mri.dicom.token;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class DicomWebTokenGrantTest {

  private static final String STUDY = "1.2.840.113619.2.55.3.1";
  private static final String OTHER = "1.2.840.113619.2.55.3.2";

  private static DicomWebTokenGrant grant(String studyUid) {
    return new DicomWebTokenGrant(UUID.randomUUID(), UUID.randomUUID(), List.of("RADIOLOGIST"), studyUid, null);
  }

  @Test
  void launchTokenReadsOnlyItsOwnStudy() {
    DicomWebTokenGrant launch = grant(STUDY);

    assertThat(launch.permits("GET", "/studies/" + STUDY + "/series")).isTrue();
    assertThat(launch.permits("GET", "/studies/" + STUDY + "/series/1.2.3/metadata")).isTrue();
    assertThat(launch.permits("GET", "/studies/" + STUDY)).isTrue();

    assertThat(launch.permits("GET", "/studies/" + OTHER + "/series")).isFalse();
    assertThat(launch.permits("GET", "/studies?PatientID=123")).isFalse();
    assertThat(launch.permits("GET", "/series")).isFalse();
    // A UID that merely starts with the allowed one is a different study
    assertThat(launch.permits("GET", "/studies/" + STUDY + "1/series")).isFalse();
  }

  @Test
  void launchTokenCannotStore() {
    assertThat(grant(STUDY).permits("POST", "/studies/" + STUDY)).isFalse();
    assertThat(grant(STUDY).permits("POST", "/studies")).isFalse();
  }

  @Test
  void personalTokenReadsAnythingAndStoresOnlyViaStow() {
    DicomWebTokenGrant personal = grant(null);

    assertThat(personal.permits("GET", "/studies")).isTrue();
    assertThat(personal.permits("GET", "/studies/" + OTHER + "/series/1.2/instances/3.4/frames/1")).isTrue();
    assertThat(personal.permits("POST", "/studies")).isTrue();
    assertThat(personal.permits("POST", "/studies/" + STUDY)).isTrue();

    assertThat(personal.permits("POST", "/studies/" + STUDY + "/series")).isFalse();
    assertThat(personal.permits("DELETE", "/studies/" + STUDY)).isFalse();
    assertThat(personal.permits("OPTIONS", "/studies")).isFalse();
  }

  @Test
  void studyUidIsExtractedFromStudyLevelPathsOnly() {
    assertThat(DicomWebTokenGrant.studyUidOf("/studies/" + STUDY + "/series")).isEqualTo(STUDY);
    assertThat(DicomWebTokenGrant.studyUidOf("/studies/" + STUDY)).isEqualTo(STUDY);
    assertThat(DicomWebTokenGrant.studyUidOf("/studies")).isNull();
    assertThat(DicomWebTokenGrant.studyUidOf("/series?StudyInstanceUID=" + STUDY)).isNull();
  }
}
