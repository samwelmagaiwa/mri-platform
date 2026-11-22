package mnh.mri.mwl;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import mnh.mri.mwl.entity.WorklistEntry;
import mnh.mri.study.entity.StudyPriority;
import org.junit.jupiter.api.Test;

class DicomIdentifiersTest {

  @Test
  void generatedUidsAreValidUniqueAndWithinSixtyFourChars() {
    Set<String> seen = new HashSet<>();
    for (int i = 0; i < 2000; i++) {
      String uid = DicomIdentifiers.newUid();
      assertThat(uid).matches("2\\.25\\.(0|[1-9][0-9]*)").hasSizeLessThanOrEqualTo(64);
      assertThat(seen.add(uid)).isTrue();
    }
  }

  @Test
  void accessionFitsTheSixteenCharacterLimit() {
    String acc = DicomIdentifiers.accession(1_234_567, ZoneId.of("Africa/Dar_es_Salaam"));
    assertThat(acc).matches("MNH\\d{6}\\d{5}").hasSize(14);
    assertThat(acc).endsWith("34567");                 // sequence wraps at 100 000
  }

  @Test
  void personNameStripsDicomDelimitersAndControlCharacters() {
    assertThat(DicomIdentifiers.personName(" Juma ", "Asha")).isEqualTo("Juma^Asha");
    assertThat(DicomIdentifiers.personName("O^Neil\\X", "A=B\n")).isEqualTo("O Neil X^A B");
    assertThat(DicomIdentifiers.personName("Juma", " ")).isEqualTo("Juma");
    assertThatThrownBy(() -> DicomIdentifiers.personName(" ", null))
        .isInstanceOf(IllegalArgumentException.class);
  }

  @Test
  void identifiersRejectBackslashesAndOverlongValues() {
    assertThat(DicomIdentifiers.isSafeId("MNH-0001", 64)).isTrue();
    assertThat(DicomIdentifiers.isSafeId("A\\B", 64)).isFalse();
    assertThat(DicomIdentifiers.isSafeId(" lead", 64)).isFalse();
    assertThat(DicomIdentifiers.isSafeId("x".repeat(17), 16)).isFalse();
    assertThat(DicomIdentifiers.isAeTitle("SIEMENS_MR1")).isTrue();
    assertThat(DicomIdentifiers.isAeTitle("TOO_LONG_AE_TITLE_X")).isFalse();
    assertThat(DicomIdentifiers.isAeTitle("BAD\\AE")).isFalse();
  }

  @Test
  @SuppressWarnings("unchecked")
  void worklistTagsCarryMatchingIdentifiersInHospitalLocalTime() {
    WorklistEntry e = new WorklistEntry();
    e.setPatientId("MNH-1");
    e.setPatientName("Juma^Asha");
    e.setModality("MR");
    e.setStationAet("SIEMENS_MR1");
    e.setAccessionNumber("MNH26112000001");
    e.setStudyInstanceUid("2.25.123");
    e.setProcedureDescription("MRI brain");
    e.setPriority(StudyPriority.URGENT);
    e.setScheduledStart(Instant.parse("2026-11-20T06:30:00Z"));     // 09:30 in Dar es Salaam

    Map<String, Object> tags = (Map<String, Object>)
        WorklistTagBuilder.tags(e, ZoneId.of("Africa/Dar_es_Salaam")).get("Tags");
    Map<String, Object> step = ((java.util.List<Map<String, Object>>)
        tags.get("ScheduledProcedureStepSequence")).get(0);

    assertThat(tags).containsEntry("StudyInstanceUID", "2.25.123")
        .containsEntry("AccessionNumber", "MNH26112000001")
        .containsEntry("RequestedProcedurePriority", "HIGH")
        .containsEntry("SpecificCharacterSet", "ISO_IR 192")
        .doesNotContainKey("PatientBirthDate");
    assertThat(step).containsEntry("Modality", "MR")
        .containsEntry("ScheduledStationAETitle", "SIEMENS_MR1")
        .containsEntry("ScheduledProcedureStepStartDate", "20261120")
        .containsEntry("ScheduledProcedureStepStartTime", "093000");
  }
}
