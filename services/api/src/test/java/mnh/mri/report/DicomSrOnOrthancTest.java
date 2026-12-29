package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.auth.entity.User;
import mnh.mri.report.DicomSrService.Copies;
import mnh.mri.report.DicomSrService.SrRef;
import mnh.mri.report.entity.Addendum;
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

  @Test
  void anAddendumGivesASecondSrThatNamesTheFirstAndARepeatAddsNothing() {
    Map<?, ?> image = image(Map.of("PatientID", "TEST-" + UUID.randomUUID()));
    Report report = report(image, "Findings", "Impression");
    SrRef signed = sr().store(report, List.of(), "dr.reader", List.of());
    List<Addendum> addenda = List.of(addendum("Seen again:\nno change"));

    SrRef addended = sr().store(report, addenda, "dr.reader", List.of(signed));
    SrRef again = sr().store(report, addenda, "dr.reader", List.of(signed));

    assertThat(again).isEqualTo(addended);
    assertThat(instancesOf(image.get("ParentStudy"))).as("the image and two SRs").hasSize(3);
    Map<?, ?> tags = tagsOf(instanceWith(addended));
    assertThat(tags.get("PredecessorDocumentsSequence").toString())
        .contains(signed.sopInstanceUid(), signed.seriesInstanceUid(), "121361", "Addended report",
            (String) tags.get("StudyInstanceUID"));
    assertThat(tags.get("VerifyingObserverSequence").toString())
        .contains("dr.reader", "20260102101500+0000", "dr.second", "20260103080000+0000");
    assertThat(textsOf(instanceWith(addended)))
        .containsExactly("Findings", "Impression", "Seen again:\r\nno change");
  }

  @Test
  void theCopyInThePacsIsRecognisedAndAnOutdatedOneIsNot() {
    Map<?, ?> image = image(Map.of("PatientID", "TEST-" + UUID.randomUUID()));
    // An odd and an even length, trailing blanks and a value too long for Orthanc to list unasked.
    Report report = report(image, "Signal ≤ normal – no change. ".repeat(100) + "  \n", "No change");
    SrRef signed = sr().store(report, List.of(), "dr.reader", List.of());

    assertThat(sr().findCopies(report, List.of(), "dr.reader"))
        .isEqualTo(new Copies(Optional.of(signed), List.of()));
    assertThat(sr().findCopies(report, List.of(), "dr.other"))
        .isEqualTo(new Copies(Optional.empty(), List.of(signed)));
    assertThat(sr().findCopies(report, List.of(addendum("Later")), "dr.reader"))
        .isEqualTo(new Copies(Optional.empty(), List.of(signed)));
  }

  @Test
  void theStudysModalityStaysThatOfItsImages() {
    Map<?, ?> image = image(Map.of("PatientID", "TEST-" + UUID.randomUUID()));
    sign(image, "Findings", null);

    var study = orthanc().fetchStudy((String) image.get("ParentStudy"));

    assertThat(study.modality()).isEqualTo("MR");
    assertThat(orthanc().sampleInstanceTags((String) image.get("ParentStudy"))).containsEntry("Modality", "MR");
  }

  private String sign(Map<?, ?> image, String content, String impression) {
    return instanceWith(sr().store(report(image, content, impression), List.of(), "dr.reader", List.of()));
  }

  private static OrthancClient orthanc() {
    return new OrthancClient(new RestTemplateBuilder(), URL, "", "");
  }

  private static DicomSrService sr() {
    return new DicomSrService(orthanc(), SystemSettings.defaults());
  }

  private static Report report(Map<?, ?> image, String content, String impression) {
    Study study = new Study();
    study.setOrthancId((String) image.get("ParentStudy"));
    Report report = new Report();
    report.setId(UUID.randomUUID());
    report.setStudy(study);
    report.setContent(content);
    report.setImpression(impression);
    report.setSignedAt(Instant.parse("2026-01-02T10:15:00Z"));
    return report;
  }

  private static Addendum addendum(String content) {
    User author = new User();
    author.setUsername("dr.second");
    Addendum addendum = new Addendum();
    addendum.setAuthor(author);
    addendum.setContent(content);
    addendum.setCreatedAt(Instant.parse("2026-01-03T08:00:00Z"));
    return addendum;
  }

  /** The Orthanc ID of the stored instance with that SOP Instance UID. */
  private String instanceWith(SrRef sr) {
    List<?> found = rest.postForObject(URL + "/tools/lookup", sr.sopInstanceUid(), List.class);
    assertThat(found).as("Orthanc stored the SR").hasSize(1);
    return (String) ((Map<?, ?>) found.get(0)).get("ID");
  }

  private List<?> instancesOf(Object studyId) {
    return rest.getForObject(URL + "/studies/{id}/instances", List.class, studyId);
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
