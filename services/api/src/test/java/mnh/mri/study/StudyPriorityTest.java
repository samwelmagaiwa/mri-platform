package mnh.mri.study;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.Optional;
import java.util.UUID;
import mnh.mri.study.entity.Study;
import mnh.mri.study.entity.StudyPriority;
import mnh.mri.study.entity.StudyStatus;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.server.ResponseStatusException;

@ExtendWith(MockitoExtension.class)
class StudyPriorityTest {

  @Mock StudyRepository studyRepo;
  @Mock mnh.mri.worklist.WorklistSseController worklistSse;
  @Mock mnh.mri.notification.NotificationService notificationService;
  @Mock mnh.mri.clinician.repository.ClinicianPatientAccessRepository clinicianAccessRepo;
  @Mock mnh.mri.report.repository.ReportRepository reportRepo;
  @Mock mnh.mri.series.repository.SeriesRepository seriesRepo;
  @Mock mnh.mri.analysis.repository.AnalysisJobRepository analysisJobRepo;
  @Mock mnh.mri.analysis.repository.SuggestedRegionRepository suggestedRegionRepo;
  @Mock mnh.mri.assignment.repository.AssignmentRepository assignmentRepo;
  @Mock mnh.mri.fhir.FhirService fhirService;
  @Mock mnh.mri.webhook.OrthancClient orthancClient;
  @Mock mnh.mri.mwl.OrderPriorityResolver orderPriority;

  StudyService studyService;

  // Built explicitly: @InjectMocks would pass null for the Optional<PhiMasker> parameter.
  @org.junit.jupiter.api.BeforeEach
  void setUp() {
    studyService = new StudyService(studyRepo, seriesRepo, clinicianAccessRepo, fhirService,
        analysisJobRepo, suggestedRegionRepo, assignmentRepo, reportRepo, orthancClient,
        worklistSse, notificationService, orderPriority, java.util.Optional.empty());
  }

  @Test
  void setPriority_updatesStudyAndSavesIt() {
    UUID studyId = UUID.randomUUID();
    Study study = new Study();
    study.setId(studyId);
    study.setStatus(StudyStatus.RECEIVED);
    study.setPriority(StudyPriority.ROUTINE);
    given(studyRepo.findById(studyId)).willReturn(Optional.of(study));
    given(studyRepo.save(any())).willAnswer(inv -> inv.getArgument(0));

    var result = studyService.setPriority(studyId, StudyPriority.STAT);

    assertThat(study.getPriority()).isEqualTo(StudyPriority.STAT);
    verify(studyRepo).save(study);
    verify(worklistSse).broadcast(any());
  }

  @Test
  void aStatStudyIsAnnouncedOnlyAfterItIsCommitted() {
    given(orderPriority.priorityOf(null, "ACC-1")).willReturn(StudyPriority.STAT);
    given(studyRepo.save(any())).willAnswer(inv -> inv.getArgument(0));
    given(studyRepo.claimStatNotification(any(), any())).willReturn(1);

    TransactionSynchronizationManager.initSynchronization();
    try {
      studyService.createStudy(new mnh.mri.study.dto.StudyCreateDto(
          "orthanc-1", "P-1", "TEST^PATIENT", null, null, "ACC-1", "MR"));
      verifyNoInteractions(notificationService);
      TransactionSynchronizationManager.getSynchronizations().forEach(TransactionSynchronization::afterCommit);
    } finally {
      TransactionSynchronizationManager.clearSynchronization();
    }

    verify(notificationService).notifyStatArrived(
        new mnh.mri.notification.NotificationService.StatStudyNotice("P-1", "TEST^PATIENT", "MR", "ACC-1"));
  }

  @Test
  void setPriority_throwsWhenStudyNotFound() {
    UUID studyId = UUID.randomUUID();
    given(studyRepo.findById(studyId)).willReturn(Optional.empty());

    assertThatThrownBy(() -> studyService.setPriority(studyId, StudyPriority.URGENT))
        .isInstanceOf(ResponseStatusException.class);
  }

  @Test
  void softDelete_setsDeletedAt() {
    UUID studyId = UUID.randomUUID();
    Study study = new Study();
    study.setId(studyId);
    study.setStatus(StudyStatus.RECEIVED);
    given(studyRepo.findById(studyId)).willReturn(Optional.of(study));
    given(studyRepo.save(any())).willAnswer(inv -> inv.getArgument(0));

    studyService.softDelete(studyId);

    assertThat(study.getDeletedAt()).isNotNull();
    verify(studyRepo).save(study);
  }

  @Test
  void restore_clearsDeletedAt() {
    UUID studyId = UUID.randomUUID();
    Study study = new Study();
    study.setId(studyId);
    study.setDeletedAt(java.time.Instant.now());
    given(studyRepo.findById(studyId)).willReturn(Optional.of(study));
    given(studyRepo.save(any())).willAnswer(inv -> inv.getArgument(0));

    studyService.restore(studyId);

    assertThat(study.getDeletedAt()).isNull();
  }

  @Test
  void getStudy_isNotFoundOnceSoftDeleted() {
    UUID studyId = UUID.randomUUID();
    Study study = new Study();
    study.setId(studyId);
    study.setStatus(StudyStatus.RECEIVED);
    study.setDeletedAt(java.time.Instant.now());
    given(studyRepo.findById(studyId)).willReturn(Optional.of(study));

    assertThatThrownBy(() -> studyService.getStudy(studyId))
        .isInstanceOfSatisfying(ResponseStatusException.class,
            e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
  }
}
