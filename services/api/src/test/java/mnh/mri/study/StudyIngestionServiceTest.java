package mnh.mri.study;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyShort;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import mnh.mri.study.StudyIngestionService.Outcome;
import mnh.mri.study.dto.StudyCreateDto;
import mnh.mri.study.dto.StudySummaryDto;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.OrthancStudyInfo;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class StudyIngestionServiceTest {

  private static final String ORTHANC_ID = "orthanc-study-1";

  private StudyService studyService;
  private OrthancClient orthancClient;
  private StudyIngestionService service;

  @BeforeEach
  void setUp() {
    studyService = mock(StudyService.class);
    orthancClient = mock(OrthancClient.class);
    service = new StudyIngestionService(studyService, orthancClient);
  }

  @Test
  void registersStudyWithOrthancMetadataAsReceived() {
    when(orthancClient.fetchStudy(ORTHANC_ID)).thenReturn(new OrthancStudyInfo(
        "1.2.840.1", "MNH-001", "DOE^JANE", LocalDate.of(2026, 11, 16),
        "Brain MRI", "ACC-9", "MR", 4, 512));
    StudySummaryDto created = mock(StudySummaryDto.class);
    when(studyService.createStudy(any(), any(), anyShort(), anyInt(), any())).thenReturn(created);

    var result = service.ingest(ORTHANC_ID);

    assertThat(result.outcome()).isEqualTo(Outcome.REGISTERED);
    assertThat(result.study()).isSameAs(created);
    ArgumentCaptor<StudyCreateDto> dto = ArgumentCaptor.forClass(StudyCreateDto.class);
    verify(studyService).createStudy(
        dto.capture(), eq("1.2.840.1"), eq((short) 4), eq(512), eq(StudyStatus.RECEIVED));
    assertThat(dto.getValue().patientId()).isEqualTo("MNH-001");
    assertThat(dto.getValue().modality()).isEqualTo("MR");
  }

  @Test
  void registersStudyAsProcessingWhenOrthancMetadataUnavailable() {
    when(orthancClient.fetchStudy(ORTHANC_ID)).thenReturn(null);
    when(studyService.createStudy(any(), any(), anyShort(), anyInt(), any()))
        .thenReturn(mock(StudySummaryDto.class));

    assertThat(service.ingest(ORTHANC_ID).outcome()).isEqualTo(Outcome.REGISTERED);
    verify(studyService).createStudy(
        any(), isNull(), eq((short) 0), eq(0), eq(StudyStatus.PROCESSING));
  }

  @Test
  void alreadyRegisteredStudyIsNotAnError() {
    when(studyService.createStudy(any(), any(), anyShort(), anyInt(), any()))
        .thenThrow(new ResponseStatusException(HttpStatus.CONFLICT, "Study already registered"));

    var result = service.ingest(ORTHANC_ID);

    assertThat(result.outcome()).isEqualTo(Outcome.ALREADY_REGISTERED);
    assertThat(result.study()).isNull();
  }

  @Test
  void concurrentInsertRaceIsTreatedAsAlreadyRegistered() {
    when(studyService.createStudy(any(), any(), anyShort(), anyInt(), any()))
        .thenThrow(new DataIntegrityViolationException("duplicate key orthanc_id"));

    assertThat(service.ingest(ORTHANC_ID).outcome()).isEqualTo(Outcome.ALREADY_REGISTERED);
  }

  @Test
  void otherErrorsPropagate() {
    when(studyService.createStudy(any(), any(), anyShort(), anyInt(), any()))
        .thenThrow(new ResponseStatusException(HttpStatus.BAD_REQUEST, "bad"));

    assertThatThrownBy(() -> service.ingest(ORTHANC_ID))
        .isInstanceOf(ResponseStatusException.class);
  }
}
