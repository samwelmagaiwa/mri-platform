package mnh.mri.dicom;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class DicomWebScopeTest {

  private static Map<String, String[]> params(String... keyValues) {
    Map<String, String[]> m = new HashMap<>();
    for (int i = 0; i < keyValues.length; i += 2) {
      m.merge(keyValues[i], new String[] {keyValues[i + 1]}, (a, b) -> {
        String[] both = java.util.Arrays.copyOf(a, a.length + 1);
        both[a.length] = b[0];
        return both;
      });
    }
    return m;
  }

  private static Optional<String> uid(String path, String... keyValues) {
    return DicomWebScope.singleStudyUid(path, params(keyValues));
  }

  @Test
  void aPathThatNamesAStudyGivesItsUid() {
    for (String path : new String[] {
        "/studies/1.2.840.1", "/studies/1.2.840.1/", "/studies/1.2.840.1/series", "/studies/1.2.840.1/metadata",
        "/studies/1.2.840.1/series/1.9/metadata",
        "/studies/1.2.840.1/series/1.9/instances/1.7/frames/1",
        "/studies/1.2.840.1/series/1.9/instances/1.7/frames/1,2,3",
        "/studies/1.2.840.1/series/1.9/instances/1.7/frames/1/rendered",
        "/studies/1.2.840.1/series/1.9/instances/1.7/bulkdata"}) {
      assertThat(uid(path)).as(path).contains("1.2.840.1");
    }
  }

  @Test
  void aStudySearchNamingOneStudyGivesItsUid() {
    assertThat(uid("/studies", "StudyInstanceUID", "1.2.3")).contains("1.2.3");
    assertThat(uid("/studies/", "StudyInstanceUID", "1.2.3", "includefield", "00100040")).contains("1.2.3");
    assertThat(uid("/studies", "0020000D", "1.2.3")).as("the same filter by tag").contains("1.2.3");
    assertThat(uid("/studies", "studyinstanceuid", "1.2.3")).as("any case").contains("1.2.3");
  }

  @Test
  void aSearchThatCouldReachOtherStudiesIsRefused() {
    assertThat(uid("/studies")).as("no filter: every study").isEmpty();
    assertThat(uid("/studies", "PatientID", "A")).as("another filter only").isEmpty();
    assertThat(uid("/studies", "StudyInstanceUID", "1.2.3", "StudyInstanceUID", "4.5.6")).as("two studies").isEmpty();
    assertThat(uid("/studies", "StudyInstanceUID", "1.2.3", "0020000D", "4.5.6")).as("same filter, two spellings").isEmpty();
    assertThat(uid("/studies", "StudyInstanceUID", "1.2.3\\4.5.6")).as("backslash list").isEmpty();
    assertThat(uid("/studies", "StudyInstanceUID", "1.2.3,4.5.6")).as("comma list").isEmpty();
    assertThat(uid("/studies", "StudyInstanceUID", "1.2.*")).as("wildcard").isEmpty();
    assertThat(uid("/studies", "StudyInstanceUID", "")).isEmpty();
  }

  @Test
  void searchesAboveOrBesideTheStudyLevelAreRefused() {
    for (String path : new String[] {"/series", "/instances", "/patients", "/", "", "/studies/../series", "/export"}) {
      assertThat(uid(path, "StudyInstanceUID", "1.2.3")).as(path).isEmpty();
    }
  }

  @Test
  void aUidThatIsNotAPlainDicomUidIsRefused() {
    for (String bad : new String[] {"abc", "1.2.3a", "1..2", ".1.2", "1.2.", "1.2.3;x", "1.2.3%2F..", "1.2.3 ", " 1.2.3",
        "../1.2.3", "1.2.3/../4.5.6".replace("/", ""), "9".repeat(65)}) {
      assertThat(uid("/studies/" + bad)).as("path uid '%s'", bad).isEmpty();
      assertThat(uid("/studies", "StudyInstanceUID", bad)).as("param uid '%s'", bad).isEmpty();
    }
  }

  @Test
  void escapesDotSegmentsAndOddCharactersAfterTheUidAreRefused() {
    for (String path : new String[] {
        "/studies/1.2.3/%2e%2e/4.5.6", "/studies/1.2.3/series/%2E%2E", "/studies/1.2.3/../4.5.6", "/studies/1.2.3/./series",
        "/studies/1.2.3/series\\..\\x", "/studies/1.2.3/series?x=1", "/studies/1.2.3//series", "/studies/1.2.3/series/a b"}) {
      assertThat(uid(path)).as(path).isEmpty();
    }
  }

  @Test
  void nullInputsAreRefused() {
    assertThat(DicomWebScope.singleStudyUid(null, params())).isEmpty();
    assertThat(DicomWebScope.singleStudyUid("/studies", new HashMap<>(Map.of("StudyInstanceUID", new String[] {null})))).isEmpty();
    Map<String, String[]> nullValues = new HashMap<>();
    nullValues.put("StudyInstanceUID", null);
    assertThat(DicomWebScope.singleStudyUid("/studies", nullValues)).isEmpty();
  }
}
