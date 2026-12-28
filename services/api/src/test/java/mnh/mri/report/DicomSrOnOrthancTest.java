package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.report.entity.Report;
import mnh.mri.study.entity.Study;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.web.client.RestTemplate;

/**
 * Sends the SR exactly as {@link DicomSrService} builds it to a real Orthanc.
 *
 * <p>Opt-in: set {@code ORTHANC_TEST_URL} to a throwaway Orthanc with authentication disabled, running the image
 * pinned in {@code docker-compose.yml}. It stores synthetic studies there, so never point it at a real PACS.
 */
@EnabledIfEnvironmentVariable(named = "ORTHANC_TEST_URL", matches = "https?://.+")
class DicomSrOnOrthancTest {

  private static final String URL = System.getenv("ORTHANC_TEST_URL");

  private final RestTemplate rest = new RestTemplate();

  @Test
  void aStudyWithAnAccessionNumberGetsItsSrWithTheStudysValues() {
    Map<?, ?> image = create(Map.of("Tags", Map.of(
        "SOPClassUID", "1.2.840.10008.5.1.4.1.1.4",
        "Modality", "MR",
        "PatientID", "TEST-" + UUID.randomUUID(),
        "PatientName", "TEST^PATIENT",
        "AccessionNumber", "ACC-1",
        "StudyDate", "20260102",
        "StudyTime", "101500")));
    String orthancStudyId = studyOf(image.get("ID"));
    Map<?, ?> studyTags = tagsOf(image.get("ID"));

    Study study = new Study();
    study.setOrthancId(orthancStudyId);
    study.setStudyInstanceUid((String) studyTags.get("StudyInstanceUID"));
    study.setAccessionNumber("ACC-1");
    study.setPatientId((String) studyTags.get("PatientID"));
    study.setPatientName("TEST^PATIENT");
    Report report = new Report();
    report.setId(UUID.randomUUID());
    report.setStudy(study);
    report.setContent("Findings text");
    report.setImpression("Impression text");

    OrthancClient orthanc = mock(OrthancClient.class);
    when(orthanc.createDicomInstance(any()))
        .thenAnswer(call -> (String) create(call.getArgument(0)).get("ID"));
    String sr = new DicomSrService(orthanc).createForReport(report, List.of());

    assertThat(sr).as("Orthanc accepted the SR").isNotNull();
    assertThat(studyOf(sr)).isEqualTo(orthancStudyId);
    Map<?, ?> srTags = tagsOf(sr);
    for (String tag : List.of(
        "PatientID", "PatientName", "AccessionNumber", "StudyInstanceUID", "StudyDate", "StudyTime")) {
      assertThat(srTags.get(tag)).as(tag).isEqualTo(studyTags.get(tag));
    }
    assertThat(srTags.get("Modality")).isEqualTo("SR");
    assertThat(srTags.get("ContentSequence").toString()).contains("Findings text", "Impression text");
  }

  private Map<?, ?> create(Object body) {
    return rest.postForObject(URL + "/tools/create-dicom", body, Map.class);
  }

  private String studyOf(Object instanceId) {
    return (String) rest.getForObject(URL + "/instances/{id}/study", Map.class, instanceId).get("ID");
  }

  private Map<?, ?> tagsOf(Object instanceId) {
    return rest.getForObject(URL + "/instances/{id}/simplified-tags", Map.class, instanceId);
  }
}
