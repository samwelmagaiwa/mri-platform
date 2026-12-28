package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.report.entity.Report;
import mnh.mri.settings.SystemSettings;
import mnh.mri.study.entity.Study;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.boot.restclient.RestTemplateBuilder;
import org.springframework.web.client.RestTemplate;

/**
 * Stores the SR of {@link DicomSrService} in a real Orthanc, through the real {@link OrthancClient}.
 *
 * <p>Opt-in: set {@code ORTHANC_TEST_URL} to a throwaway Orthanc with authentication disabled, running the image
 * pinned in {@code docker-compose.yml}. It stores synthetic studies there, so never point it at a real PACS.
 */
@EnabledIfEnvironmentVariable(named = "ORTHANC_TEST_URL", matches = "https?://.+")
class DicomSrOnOrthancTest {

  private static final String URL = System.getenv("ORTHANC_TEST_URL");

  private final RestTemplate rest = new RestTemplate();

  @Test
  void theSrKeepsTheSignedTextAndTheStudysValues() {
    // A Latin-1 study (Orthanc's default, like most scanners), with characters that character set cannot hold.
    Map<?, ?> image = image(Map.ofEntries(
        Map.entry("PatientID", "TEST-" + UUID.randomUUID()),
        Map.entry("PatientName", "TÉST^PATIENT"),
        Map.entry("PatientBirthDate", "19700101"),
        Map.entry("PatientSex", "F"),
        Map.entry("IssuerOfPatientID", "TEST-ISSUER"),
        Map.entry("AccessionNumber", "ACC-1"),
        Map.entry("StudyDate", "20260102"),
        Map.entry("StudyTime", "101500"),
        Map.entry("StudyDescription", "BRAIN"),
        Map.entry("StudyID", "S1"),
        Map.entry("ReferringPhysicianName", "REFERRER^TEST")));
    Map<?, ?> studyTags = tagsOf(image.get("ID"));
    assertThat(studyTags.get("SpecificCharacterSet")).isEqualTo("ISO_IR 100");

    String sr = sign(image, "≤ 5 mm, ≥ 2 – “stable” ‘x’ … µ α 中 🧠 back\\slash\nNext line", "No change");

    Map<?, ?> srTags = tagsOf(sr);
    assertThat(studyOf(sr)).isEqualTo(image.get("ParentStudy"));
    assertThat(textsOf(sr))
        .containsExactly("≤ 5 mm, ≥ 2 – “stable” ‘x’ … µ α 中 🧠 back\\slash\r\nNext line", "No change");
    for (String tag : List.of(
        "PatientID", "PatientName", "PatientBirthDate", "PatientSex", "IssuerOfPatientID", "AccessionNumber",
        "StudyInstanceUID", "StudyDate", "StudyTime", "StudyDescription", "StudyID", "ReferringPhysicianName")) {
      assertThat(srTags.get(tag)).as(tag).isEqualTo(studyTags.get(tag));
    }
    assertThat(srTags.get("SpecificCharacterSet")).isEqualTo("ISO_IR 192");
    assertThat(srTags.get("Modality")).isEqualTo("SR");
    assertThat(srTags.get("ValueType")).isEqualTo("CONTAINER");
    assertThat(srTags.get("ContinuityOfContent")).isEqualTo("SEPARATE");
    assertThat(srTags.get("VerifyingObserverSequence").toString()).contains("dr.reader", "20260102101500+0000");
    assertThat(srTags.get("ReferencedPerformedProcedureStepSequence")).isEqualTo(List.of());
    assertThat(srTags.get("PerformedProcedureCodeSequence")).isEqualTo(List.of());
  }

  @Test
  void aStudyWithoutPatientIdOrStudyDateGetsNeitherInvented() {
    Map<?, ?> image = image(Map.of("PatientID", "", "PatientName", "NOID^TEST", "StudyDate", "", "StudyTime", ""));

    String sr = sign(image, "Findings", null);

    assertThat(studyOf(sr)).isEqualTo(image.get("ParentStudy"));
    Map<?, ?> srTags = tagsOf(sr);
    for (String tag : List.of("PatientID", "StudyDate", "StudyTime", "AccessionNumber")) {
      assertThat(srTags.get(tag)).as(tag).isEqualTo("");
    }
  }

  @Test
  void aReportThatLooksLikeADataUriStaysText() {
    Map<?, ?> image = image(Map.of("PatientID", "TEST-" + UUID.randomUUID()));

    String sr = sign(image, "data:application/octet-stream;base64,aGVsbG8=", null);

    assertThat(textsOf(sr)).containsExactly("data:application/octet-stream;base64,aGVsbG8=");
  }

  @Test
  void aLongReportIsStoredWhole() {
    Map<?, ?> image = image(Map.of("PatientID", "TEST-" + UUID.randomUUID()));
    String text = "Signal ≤ normal – no change. ".repeat(3000).strip();

    String sr = sign(image, text, null);

    assertThat(textsOf(sr)).containsExactly(text);
  }

  private String sign(Map<?, ?> image, String content, String impression) {
    Study study = new Study();
    study.setOrthancId((String) image.get("ParentStudy"));
    Report report = new Report();
    report.setId(UUID.randomUUID());
    report.setStudy(study);
    report.setContent(content);
    report.setImpression(impression);
    report.setSignedAt(Instant.parse("2026-01-02T10:15:00Z"));

    var orthanc = new OrthancClient(new RestTemplateBuilder(), URL, "", "");
    String sr = new DicomSrService(orthanc, SystemSettings.defaults()).createForReport(report, List.of(), "dr.reader");
    assertThat(sr).as("Orthanc stored the SR").isNotNull();
    return sr;
  }

  /** A new study of one MR image; returns Orthanc's answer (instance and study IDs). */
  private Map<?, ?> image(Map<String, String> studyTags) {
    var tags = new java.util.HashMap<String, String>(studyTags);
    tags.put("SOPClassUID", "1.2.840.10008.5.1.4.1.1.4");
    tags.put("Modality", "MR");
    return rest.postForObject(URL + "/tools/create-dicom", Map.of("Tags", tags), Map.class);
  }

  private String studyOf(Object instanceId) {
    return (String) rest.getForObject(URL + "/instances/{id}/study", Map.class, instanceId).get("ID");
  }

  private Map<?, ?> tagsOf(Object instanceId) {
    return rest.getForObject(URL + "/instances/{id}/simplified-tags", Map.class, instanceId);
  }

  /** The text of each content item, however long (Orthanc leaves long values out unless asked). */
  private List<Object> textsOf(Object instanceId) {
    Map<?, ?> tags = rest.getForObject(
        URL + "/instances/{id}/tags?simplify&ignore-length=0040-a160", Map.class, instanceId);
    return ((List<?>) tags.get("ContentSequence")).stream()
        .map(item -> (Object) ((Map<?, ?>) item).get("TextValue"))
        .toList();
  }
}
