package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.auth.entity.User;
import mnh.mri.report.DicomSrService.Copies;
import mnh.mri.report.DicomSrService.SrRef;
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
  private static final String SR_CLASS = "1.2.840.10008.5.1.4.1.1.88.11";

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
    SrRef sr = service.store(report, List.of(), "dr.reader", List.of());

    Map<String, Object> body = sentBody();
    assertThat(body).doesNotContainKey("Parent").containsEntry("Force", true).containsEntry("InterpretBinaryTags", false);
    assertThat(tagsOf(body))
        .containsEntry("SOPInstanceUID", sr.sopInstanceUid())
        .containsEntry("SeriesInstanceUID", sr.seriesInstanceUid())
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
    service.store(report, List.of(), "dr.reader", List.of());

    assertThat(tagsOf(sentBody()))
        .containsEntry("ValueType", "CONTAINER")
        .containsEntry("ContinuityOfContent", "SEPARATE")
        .containsEntry("CompletionFlag", "COMPLETE")
        .containsEntry("VerificationFlag", "VERIFIED")
        .containsEntry("PreliminaryFlag", "FINAL")
        .containsEntry("Manufacturer", "")
        .containsEntry("InstanceNumber", "1")
        .containsEntry("ContentDate", "20260102")
        .containsEntry("ContentTime", "101500")
        .containsEntry("ReferencedPerformedProcedureStepSequence", List.of())
        .containsEntry("PerformedProcedureCodeSequence", List.of())
        .containsEntry("VerifyingObserverSequence", List.of(observer("dr.reader", "20260102101500+0000")))
        // Nothing is superseded by the first copy.
        .doesNotContainKey("PredecessorDocumentsSequence");
  }

  @Test
  void eachVersionOfAReportHasItsOwnUidAndAllShareOneSeries() {
    SrRef signed = service.store(report, List.of(), "dr.reader", List.of());
    SrRef again = service.store(report, List.of(), "dr.reader", List.of());
    SrRef addended = service.store(report, List.of(addendum("Correction", "dr.second", 1)), "dr.reader", List.of());

    // Writing the same version again yields the same instance, which the PACS keeps only once.
    assertThat(again).isEqualTo(signed);
    assertThat(addended.seriesInstanceUid()).isEqualTo(signed.seriesInstanceUid());
    assertThat(addended.sopInstanceUid()).isNotEqualTo(signed.sopInstanceUid());
    for (String uid : List.of(signed.sopInstanceUid(), signed.seriesInstanceUid(), addended.sopInstanceUid())) {
      assertThat(uid).matches("2\\.25\\.[1-9][0-9]*").hasSizeLessThanOrEqualTo(64);
    }
  }

  @Test
  void anAddendedReportNamesEveryoneWhoAttestedItAndWhen() {
    service.store(report,
        List.of(addendum("First", "dr.second", 1), addendum("Second", "dr.reader", 2)), "dr.reader", List.of());

    assertThat(tagsOf(sentBody()))
        .containsEntry("InstanceNumber", "3")
        // The latest attestation makes this the prevailing version (PS3.3 C.17.2).
        .containsEntry("ContentDate", "20260104")
        .containsEntry("VerifyingObserverSequence", List.of(
            observer("dr.reader", "20260102101500+0000"),
            observer("dr.second", "20260103101500+0000"),
            observer("dr.reader", "20260104101500+0000")));
  }

  @Test
  void aNewVersionNamesTheCopyItAddends() {
    service.store(report, List.of(addendum("Correction", "dr.second", 1)), "dr.reader",
        List.of(new SrRef("2.25.10", "2.25.11")));

    assertThat(tagsOf(sentBody())).containsEntry("PredecessorDocumentsSequence",
        predecessor("2.25.10", "2.25.11", "121361", "Addended report"));
  }

  @Test
  void aCopyThatSupersedesAnUnfaithfulOneOfTheSameReportSaysItReplacesIt() {
    service.store(report, List.of(), "dr.reader", List.of(new SrRef("2.25.10", "2.25.11")));

    assertThat(tagsOf(sentBody())).containsEntry("PredecessorDocumentsSequence",
        predecessor("2.25.10", "2.25.11", "121360", "Replaced report"));
  }

  @Test
  void aDocumentNeverNamesItselfAsItsPredecessor() {
    SrRef same = service.store(report, List.of(), "dr.reader", List.of());

    service.store(report, List.of(), "dr.renamed", List.of(same));

    assertThat(tagsOf(sentBody())).doesNotContainKey("PredecessorDocumentsSequence");
  }

  @Test
  @SuppressWarnings("unchecked")
  void theObserverNameAndOrganizationFitTheirDicomAttributes() {
    var settings = SystemSettings.fixed(Map.of(SettingKey.HOSPITAL_NAME, "H\\".repeat(50)));

    new DicomSrService(orthanc, settings).store(report, List.of(), "a^b=c\\d", List.of());

    var observer = ((List<Map<String, Object>>) tagsOf(sentBody()).get("VerifyingObserverSequence")).get(0);
    assertThat(observer)
        .containsEntry("VerifyingObserverName", "a b c d")
        .containsEntry("VerifyingOrganization", "H ".repeat(32));
  }

  @Test
  void lineBreaksBecomeCrLfAndEveryOtherCharacterIsKept() {
    report.setContent("≤ 5 mm – “stable”\nsecond\r\nthird\rfourth\tfifth");

    service.store(report, List.of(), "dr.reader", List.of());

    assertThat(contentOf(sentBody()).get(0))
        .containsEntry("TextValue", "≤ 5 mm – “stable”\r\nsecond\r\nthird\r\nfourth\tfifth");
  }

  @Test
  void anAddendumIsCodedAsAnAddendum() {
    service.store(report, List.of(addendum("Correction", "dr.second", 1)), "dr.reader", List.of());

    assertThat(contentOf(sentBody()).get(1))
        .containsEntry("TextValue", "Correction")
        .containsEntry("ConceptNameCodeSequence", List.of(Map.of(
            "CodeValue", "121078", "CodingSchemeDesignator", "DCM", "CodeMeaning", "Addendum")));
  }

  @Test
  void anSrFiledUnderAnotherStudyIsRemoved() {
    when(orthanc.createDicomInstance(any())).thenReturn(new CreatedInstance("sr-1", "another-study"));

    assertThatThrownBy(() -> service.store(report, List.of(), "dr.reader", List.of()))
        .isInstanceOf(IllegalStateException.class);

    verify(orthanc).deleteInstance("sr-1");
  }

  @Test
  void noSrWhenTheStudyCannotBeIdentified() {
    image.remove("StudyInstanceUID");

    assertThatThrownBy(() -> service.store(report, List.of(), "dr.reader", List.of()))
        .isInstanceOf(IllegalStateException.class);

    verify(orthanc, never()).createDicomInstance(any());
  }

  @Test
  void noSrWhenTheStudysImagesCannotBeRead() {
    when(orthanc.sampleInstanceTags(STUDY)).thenThrow(new RestClientException("down"));

    assertThatThrownBy(() -> service.store(report, List.of(), "dr.reader", List.of()))
        .isInstanceOf(RestClientException.class);

    verify(orthanc, never()).createDicomInstance(any());
  }

  // ── Copies already in the PACS ─────────────────────────────────────────────

  @Test
  void findsTheCopyThatIsTheReportAsItStands() {
    report.setContent("First\nSecond");
    List<Addendum> addenda = List.of(addendum("Correction", "dr.second", 1));
    service.store(report, addenda, "dr.reader", List.of());
    Map<String, Object> stored = asReadBack(tagsOf(sentBody()));
    holds(reportSeries("series-1", "i-1"), Map.of("i-1", stored));

    Copies copies = service.findCopies(report, addenda, "dr.reader");

    assertThat(copies.current()).contains(new SrRef(
        (String) stored.get("SeriesInstanceUID"), (String) stored.get("SOPInstanceUID")));
    assertThat(copies.others()).isEmpty();
  }

  @Test
  void aCopyWithOtherTextOrAnotherObserverIsNotTheReport() {
    service.store(report, List.of(), "dr.reader", List.of());
    Map<String, Object> faithful = asReadBack(tagsOf(sentBody()));
    Map<String, Object> otherText = copyOf(faithful, "2.25.21");
    otherText.put("ContentSequence", List.of(Map.of(
        "ConceptNameCodeSequence", List.of(Map.of("CodeValue", "121070")), "TextValue", "Findings ?")));
    Map<String, Object> otherObserver = copyOf(faithful, "2.25.22");
    otherObserver.put("VerifyingObserverSequence", List.of(observer("dr.other", "20260102101500+0000")));
    Map<String, Object> noObserver = copyOf(faithful, "2.25.23");
    noObserver.remove("VerifyingObserverSequence");
    holds(reportSeries("series-1", "i-1", "i-2", "i-3"),
        Map.of("i-1", otherText, "i-2", otherObserver, "i-3", noObserver));

    Copies copies = service.findCopies(report, List.of(), "dr.reader");

    assertThat(copies.current()).isEmpty();
    assertThat(copies.others()).extracting(SrRef::sopInstanceUid).containsExactly("2.25.21", "2.25.22", "2.25.23");
  }

  @Test
  void onlyTheReportSeriesIsRead() {
    holds(List.of(
        series("MR", "T1", "1", "i-mr"),
        series("SR", "Measurements", "1000", "i-other-sr"),
        series("SR", "Radiology Report", "7", "i-imported-report")), Map.of());

    Copies copies = service.findCopies(report, List.of(), "dr.reader");

    assertThat(copies.current()).isEmpty();
    assertThat(copies.others()).isEmpty();
    verify(orthanc, times(0)).instanceTags(any());
  }

  private void holds(List<Map<String, Object>> series, Map<String, Map<String, Object>> instances) {
    when(orthanc.studySeries(STUDY)).thenReturn(series);
    instances.forEach((id, tags) -> when(orthanc.instanceTags(id)).thenReturn(tags));
  }

  private static List<Map<String, Object>> reportSeries(String id, String... instances) {
    return List.of(series("SR", "Radiology Report", "1000", instances));
  }

  private static Map<String, Object> series(String modality, String description, String number, String... instances) {
    return Map.of(
        "MainDicomTags", Map.of("Modality", modality, "SeriesDescription", description, "SeriesNumber", number),
        "Instances", List.of(instances));
  }

  /** What Orthanc answers for a stored SR: the tags sent, without the empty observer code sequence. */
  private static Map<String, Object> asReadBack(Map<String, Object> sent) {
    return new LinkedHashMap<>(sent);
  }

  private static Map<String, Object> copyOf(Map<String, Object> tags, String sopInstanceUid) {
    Map<String, Object> copy = new LinkedHashMap<>(tags);
    copy.put("SOPInstanceUID", sopInstanceUid);
    return copy;
  }

  private static Map<String, Object> observer(String name, String at) {
    return Map.of(
        "VerifyingObserverName", name,
        "VerifyingObserverIdentificationCodeSequence", List.of(),
        "VerifyingOrganization", "Muhimbili National Hospital",
        "VerificationDateTime", at);
  }

  private static List<Map<String, Object>> predecessor(String series, String sop, String code, String meaning) {
    return List.of(Map.of(
        "StudyInstanceUID", "1.2.3",
        "ReferencedSeriesSequence", List.of(Map.of(
            "SeriesInstanceUID", series,
            "ReferencedSOPSequence", List.of(Map.of(
                "ReferencedSOPClassUID", SR_CLASS,
                "ReferencedSOPInstanceUID", sop,
                "PurposeOfReferenceCodeSequence", List.of(Map.of(
                    "CodeValue", code, "CodingSchemeDesignator", "DCM", "CodeMeaning", meaning))))))));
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

  private static Addendum addendum(String content, String author, int daysAfterSigning) {
    User user = new User();
    user.setUsername(author);
    Addendum addendum = new Addendum();
    addendum.setAuthor(user);
    addendum.setContent(content);
    addendum.setCreatedAt(Instant.parse("2026-01-02T10:15:00Z").plusSeconds(daysAfterSigning * 86_400L));
    return addendum;
  }

  /** The body of the last SR sent. */
  @SuppressWarnings("unchecked")
  private Map<String, Object> sentBody() {
    ArgumentCaptor<Map<String, Object>> body = ArgumentCaptor.forClass(Map.class);
    verify(orthanc, org.mockito.Mockito.atLeastOnce()).createDicomInstance(body.capture());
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
