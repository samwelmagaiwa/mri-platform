package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.settings.SettingKey;
import mnh.mri.settings.SystemSettings;
import mnh.mri.study.entity.Study;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.CreatedInstance;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.client.RestClientException;

class DicomSrServiceTest {

  private static final String STUDY = "orthanc-study-1";

  private final OrthancClient orthanc = mock(OrthancClient.class);
  private final DicomSrService service = new DicomSrService(orthanc, SystemSettings.defaults());

  /** The tags of one of the study's images, as Orthanc returns them. */
  private final Map<String, Object> image = new LinkedHashMap<>(Map.of(
      "StudyInstanceUID", "1.2.3",
      "PatientID", "P-1",
      "PatientName", "TEST^PATIENT",
      "AccessionNumber", "ACC-1",
      "IssuerOfPatientID", "MNH",
      "Modality", "MR",
      "SeriesDescription", "T1"));

  private final Report report = signedReport("Findings");

  @BeforeEach
  void study() {
    when(orthanc.sampleInstanceTags(STUDY)).thenReturn(image);
    when(orthanc.createDicomInstance(any())).thenReturn(new CreatedInstance("sr-1", STUDY));
  }

  @Test
  void theSrCopiesThePatientAndStudyValuesOfTheStudysImagesAndIsUtf8() {
    assertThat(service.createForReport(report, List.of(), "dr.reader")).isEqualTo("sr-1");

    Map<String, Object> body = sentBody();
    assertThat(body).doesNotContainKey("Parent").containsEntry("Force", true).containsEntry("InterpretBinaryTags", false);
    assertThat(tagsOf(body))
        .containsEntry("SpecificCharacterSet", "ISO_IR 192")
        .containsEntry("StudyInstanceUID", "1.2.3")
        .containsEntry("PatientID", "P-1")
        .containsEntry("PatientName", "TEST^PATIENT")
        .containsEntry("AccessionNumber", "ACC-1")
        .containsEntry("IssuerOfPatientID", "MNH")
        // Required attributes the study has no value for are sent empty, so Orthanc cannot invent one.
        .containsEntry("StudyDate", "")
        .containsEntry("StudyTime", "")
        .containsEntry("StudyID", "")
        .containsEntry("PatientBirthDate", "")
        .containsEntry("PatientSex", "")
        .containsEntry("ReferringPhysicianName", "")
        // Series values of the image stay with the image.
        .containsEntry("Modality", "SR")
        .containsEntry("SeriesDescription", "Radiology Report");
  }

  @Test
  void theSrStatesWhatBasicTextSrRequires() {
    service.createForReport(report, List.of(), "dr.reader");

    assertThat(tagsOf(sentBody()))
        .containsEntry("ValueType", "CONTAINER")
        .containsEntry("ContinuityOfContent", "SEPARATE")
        .containsEntry("CompletionFlag", "COMPLETE")
        .containsEntry("VerificationFlag", "VERIFIED")
        .containsEntry("Manufacturer", "")
        .containsEntry("ReferencedPerformedProcedureStepSequence", List.of())
        .containsEntry("PerformedProcedureCodeSequence", List.of())
        .containsEntry("VerifyingObserverSequence", List.of(Map.of(
            "VerifyingObserverName", "dr.reader",
            "VerifyingObserverIdentificationCodeSequence", List.of(),
            "VerifyingOrganization", "Muhimbili National Hospital",
            "VerificationDateTime", "20260102101500+0000")));
  }

  @Test
  @SuppressWarnings("unchecked")
  void theObserverNameAndOrganizationFitTheirDicomAttributes() {
    var settings = SystemSettings.fixed(Map.of(SettingKey.HOSPITAL_NAME, "H\\".repeat(50)));

    new DicomSrService(orthanc, settings).createForReport(report, List.of(), "a^b=c\\d");

    var observer = ((List<Map<String, Object>>) tagsOf(sentBody()).get("VerifyingObserverSequence")).get(0);
    assertThat(observer)
        .containsEntry("VerifyingObserverName", "a b c d")
        .containsEntry("VerifyingOrganization", "H ".repeat(32));
  }

  @Test
  void lineBreaksBecomeCrLfAndEveryOtherCharacterIsKept() {
    report.setContent("≤ 5 mm – “stable”\nsecond\r\nthird\rfourth\tfifth");

    service.createForReport(report, List.of(), "dr.reader");

    assertThat(contentOf(sentBody()).get(0))
        .containsEntry("TextValue", "≤ 5 mm – “stable”\r\nsecond\r\nthird\r\nfourth\tfifth");
  }

  @Test
  void anAddendumIsCodedAsAnAddendum() {
    Addendum addendum = new Addendum();
    addendum.setContent("Correction");

    service.createForReport(report, List.of(addendum), "dr.reader");

    assertThat(contentOf(sentBody()).get(1))
        .containsEntry("TextValue", "Correction")
        .containsEntry("ConceptNameCodeSequence", List.of(Map.of(
            "CodeValue", "121078", "CodingSchemeDesignator", "DCM", "CodeMeaning", "Addendum")));
  }

  @Test
  void anSrFiledUnderAnotherStudyIsRemoved() {
    when(orthanc.createDicomInstance(any())).thenReturn(new CreatedInstance("sr-1", "another-study"));

    assertThat(service.createForReport(report, List.of(), "dr.reader")).isNull();

    verify(orthanc).deleteInstance("sr-1");
  }

  @Test
  void noSrWhenTheStudyCannotBeIdentified() {
    image.remove("StudyInstanceUID");

    assertThat(service.createForReport(report, List.of(), "dr.reader")).isNull();

    verify(orthanc, never()).createDicomInstance(any());
  }

  @Test
  void noSrWhenTheStudysImagesCannotBeRead() {
    when(orthanc.sampleInstanceTags(STUDY)).thenThrow(new RestClientException("down"));

    assertThat(service.createForReport(report, List.of(), "dr.reader")).isNull();

    verify(orthanc, never()).createDicomInstance(any());
  }

  private static Report signedReport(String content) {
    Study study = new Study();
    study.setOrthancId(STUDY);
    Report report = new Report();
    report.setId(UUID.randomUUID());
    report.setStudy(study);
    report.setContent(content);
    report.setSignedAt(Instant.parse("2026-01-02T10:15:00Z"));
    return report;
  }

  @SuppressWarnings("unchecked")
  private Map<String, Object> sentBody() {
    ArgumentCaptor<Map<String, Object>> body = ArgumentCaptor.forClass(Map.class);
    verify(orthanc).createDicomInstance(body.capture());
    return body.getValue();
  }

  @SuppressWarnings("unchecked")
  private static Map<String, Object> tagsOf(Map<String, Object> body) {
    return (Map<String, Object>) body.get("Tags");
  }

  @SuppressWarnings("unchecked")
  private static List<Map<String, Object>> contentOf(Map<String, Object> body) {
    return (List<Map<String, Object>>) tagsOf(body).get("ContentSequence");
  }
}
