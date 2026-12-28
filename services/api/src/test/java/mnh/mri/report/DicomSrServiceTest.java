package mnh.mri.report;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import mnh.mri.report.entity.Report;
import mnh.mri.study.entity.Study;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class DicomSrServiceTest {

  private final OrthancClient orthanc = mock(OrthancClient.class);

  @Test
  @SuppressWarnings("unchecked")
  void theSrJoinsTheStudyWithoutRestatingItsValues() {
    Study study = new Study();
    study.setOrthancId("orthanc-study-1");
    study.setStudyInstanceUid("1.2.3");
    study.setStudyDate(LocalDate.of(2026, 1, 2));
    study.setAccessionNumber("ACC-1");
    study.setPatientId("P-1");
    study.setPatientName("TEST^PATIENT");
    Report report = new Report();
    report.setId(UUID.randomUUID());
    report.setStudy(study);
    report.setContent("Findings");
    when(orthanc.createDicomInstance(any())).thenReturn("sr-1");

    assertThat(new DicomSrService(orthanc).createForReport(report, List.of())).isEqualTo("sr-1");

    ArgumentCaptor<Map<String, Object>> body = ArgumentCaptor.forClass(Map.class);
    verify(orthanc).createDicomInstance(body.capture());
    assertThat(body.getValue()).containsEntry("Parent", "orthanc-study-1");
    assertThat((Map<String, Object>) body.getValue().get("Tags"))
        .containsEntry("Modality", "SR")
        .containsKey("ContentSequence")
        .doesNotContainKeys(
            "PatientName", "PatientID", "AccessionNumber", "StudyInstanceUID", "StudyDate", "StudyTime");
  }
}
