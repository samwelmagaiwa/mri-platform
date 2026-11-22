package mnh.mri.study.correction;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.report.entity.Report;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.repository.ReportRepository;
import mnh.mri.series.entity.Series;
import mnh.mri.series.repository.SeriesRepository;
import mnh.mri.study.StudyIngestionService;
import mnh.mri.study.StudyService;
import mnh.mri.study.correction.dto.CorrectionDtos.CorrectPatientRequest;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.OrthancChange;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.web.server.ResponseStatusException;

class StudyCorrectionServiceTest {

  private StudyRepository studyRepo;
  private SeriesRepository seriesRepo;
  private ReportRepository reportRepo;
  private OrthancClient orthanc;
  private StudyCorrectionRepository corrections;
  private AuditService audit;
  private StudyCorrectionService service;
  private final UUID user = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    studyRepo = mock(StudyRepository.class);
    seriesRepo = mock(SeriesRepository.class);
    reportRepo = mock(ReportRepository.class);
    orthanc = mock(OrthancClient.class);
    corrections = mock(StudyCorrectionRepository.class);
    audit = mock(AuditService.class);
    service = new StudyCorrectionService(studyRepo, seriesRepo, reportRepo, mock(StudyService.class),
        mock(StudyIngestionService.class), orthanc, corrections, audit, new ObjectMapper());
    when(reportRepo.findByStudyId(any())).thenReturn(Optional.empty());
  }

  private Study study(String orthancId) {
    Study s = new Study();
    s.setId(UUID.randomUUID());
    s.setOrthancId(orthancId);
    s.setPatientId("WRONG-1");
    s.setPatientName("WRONG^PATIENT");
    s.setStatus(StudyStatus.RECEIVED);
    when(studyRepo.findById(s.getId())).thenReturn(Optional.of(s));
    return s;
  }

  private static CorrectPatientRequest fix() {
    return new CorrectPatientRequest("MNH-123", "Juma", "Asha", null, "F", "Wrong patient selected at the scanner");
  }

  private StudyCorrection lastRecord() {
    ArgumentCaptor<StudyCorrection> c = ArgumentCaptor.forClass(StudyCorrection.class);
    verify(corrections).save(c.capture());
    return c.getValue();
  }

  @Test
  @SuppressWarnings("unchecked")
  void correctionRewritesTagsRepointsTheRecordAndKeepsHistory() {
    Study s = study("old-orthanc");
    when(orthanc.modifyStudyPatient(eq("old-orthanc"), anyMap())).thenReturn(new OrthancChange("new-orthanc", 0));

    var result = service.correctPatient(s.getId(), fix(), user);

    ArgumentCaptor<Map<String, String>> replace = ArgumentCaptor.forClass(Map.class);
    verify(orthanc).modifyStudyPatient(eq("old-orthanc"), replace.capture());
    assertThat(replace.getValue()).containsEntry("PatientID", "MNH-123").containsEntry("PatientName", "Juma^Asha")
        .containsEntry("PatientSex", "F");
    assertThat(s.getOrthancId()).isEqualTo("new-orthanc");
    assertThat(s.getPatientId()).isEqualTo("MNH-123");
    assertThat(result.orthancStudyId()).isEqualTo("new-orthanc");

    StudyCorrection rec = lastRecord();
    assertThat(rec.getOutcome()).isEqualTo("SUCCESS");
    assertThat(rec.getBeforeValues()).contains("WRONG-1");
    assertThat(rec.getAfterValues()).contains("MNH-123");
    assertThat(rec.getOrthancOldId()).isEqualTo("old-orthanc");
    verify(audit).log(eq("STUDY_PATIENT_CORRECTED"), eq("SUCCESS"), eq(user), any(), any(), any(), any());
  }

  @Test
  void signedReportBlocksCorrection() {
    Study s = study("o1");
    Report r = mock(Report.class);
    when(r.getStatus()).thenReturn(ReportStatus.SIGNED);
    when(reportRepo.findByStudyId(s.getId())).thenReturn(Optional.of(r));

    assertThatThrownBy(() -> service.correctPatient(s.getId(), fix(), user))
        .isInstanceOf(ResponseStatusException.class).hasMessageContaining("signed report");
    verify(orthanc, never()).modifyStudyPatient(anyString(), anyMap());
  }

  @Test
  void runningAiBlocksCorrection() {
    Study s = study("o1");
    s.setStatus(StudyStatus.ANALYSIS_PENDING);
    assertThatThrownBy(() -> service.correctPatient(s.getId(), fix(), user)).hasMessageContaining("AI analysis");
  }

  @Test
  void partialPacsFailureIsRecordedAndTheRecordIsNotRepointed() {
    Study s = study("old-orthanc");
    when(orthanc.modifyStudyPatient(anyString(), anyMap())).thenReturn(new OrthancChange("new-orthanc", 3));

    assertThatThrownBy(() -> service.correctPatient(s.getId(), fix(), user))
        .hasMessageContaining("3 image(s) could not be rewritten");
    assertThat(s.getOrthancId()).isEqualTo("old-orthanc");
    assertThat(lastRecord().getOutcome()).isEqualTo("FAILED");
  }

  @Test
  void mergeRetiresTheSourceAndRefusesReportedOrSelfMerges() {
    Study target = study("t");
    Study source = study("s");
    assertThatThrownBy(() -> service.merge(target.getId(), target.getId(), "same study twice", user))
        .hasMessageContaining("into itself");

    when(reportRepo.findByStudyId(source.getId())).thenReturn(Optional.of(mock(Report.class)));
    assertThatThrownBy(() -> service.merge(target.getId(), source.getId(), "duplicate registration", user))
        .hasMessageContaining("has a report");

    when(reportRepo.findByStudyId(source.getId())).thenReturn(Optional.empty());
    when(orthanc.studySeriesIds("s")).thenReturn(List.of("se1", "se2"));
    when(orthanc.mergeIntoStudy("t", List.of("se1", "se2"))).thenReturn(new OrthancChange("t", 0));
    var result = service.merge(target.getId(), source.getId(), "duplicate registration", user);

    assertThat(result.message()).contains("2 series merged");
    assertThat(source.getDeletedAt()).isNotNull();
    assertThat(target.getDeletedAt()).isNull();
  }

  @Test
  void splitNeedsSomeButNotAllSeriesOfTheStudy() {
    Study s = study("o1");
    Series a = new Series();
    a.setId(UUID.randomUUID());
    a.setOrthancId("sa");
    Series b = new Series();
    b.setId(UUID.randomUUID());
    b.setOrthancId("sb");
    when(seriesRepo.findByStudyId(s.getId())).thenReturn(List.of(a, b));

    assertThatThrownBy(() -> service.split(s.getId(), List.of(a.getId(), b.getId()), "move all series", user))
        .hasMessageContaining("only some series");
    assertThatThrownBy(() -> service.split(s.getId(), List.of(UUID.randomUUID()), "unknown series", user))
        .hasMessageContaining("do not belong");
    verify(orthanc, never()).splitStudy(anyString(), anyList());
  }
}
