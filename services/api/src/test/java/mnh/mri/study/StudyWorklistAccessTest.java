package mnh.mri.study;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.UUID;
import mnh.mri.clinician.entity.ClinicianPatientAccess;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;

/** The worklist query for a doctor: their patients only, and a patientId filter can narrow it but never widen it. */
class StudyWorklistAccessTest {

  private final StudyRepository studyRepo = mock(StudyRepository.class);
  private final ClinicianPatientAccessRepository grants = mock(ClinicianPatientAccessRepository.class);
  private final Pageable page = PageRequest.of(0, 25);
  private final UUID doctor = UUID.randomUUID();
  private StudyService service;

  @BeforeEach
  void service() {
    service = new StudyService(studyRepo, mock(mnh.mri.series.repository.SeriesRepository.class), grants,
        mock(mnh.mri.fhir.FhirService.class), mock(mnh.mri.analysis.repository.AnalysisJobRepository.class),
        mock(mnh.mri.analysis.repository.SuggestedRegionRepository.class),
        mock(mnh.mri.assignment.repository.AssignmentRepository.class),
        mock(mnh.mri.report.repository.ReportRepository.class), mock(mnh.mri.webhook.OrthancClient.class),
        mock(mnh.mri.worklist.WorklistSseController.class), mock(mnh.mri.notification.NotificationService.class),
        mock(mnh.mri.mwl.OrderPriorityResolver.class), java.util.Optional.empty());
    when(studyRepo.findAll(any(Specification.class), any(Pageable.class))).thenReturn(new PageImpl<>(List.of(new Study())));
    var a = new ClinicianPatientAccess();
    a.setClinicianId(doctor);
    a.setPatientId("A");
    when(grants.findByClinicianId(doctor)).thenReturn(List.of(a));
  }

  private Page<?> worklist(String patientId, UUID user, boolean clinicianOnly) {
    return service.getWorklist(null, null, null, null, null, patientId, null, null, user, clinicianOnly, page);
  }

  @Test
  void aDoctorWithAssignedPatientsGetsTheWorklist() {
    assertThat(worklist(null, doctor, true).getTotalElements()).isEqualTo(1);
    verify(studyRepo).findAll(any(Specification.class), any(Pageable.class));
  }

  @Test
  void askingForTheirOwnPatientByIdStillWorks() {
    assertThat(worklist("A", doctor, true).getTotalElements()).isEqualTo(1);
  }

  @Test
  void aPatientIdFilterCannotReachAnotherPatient() {
    // This is the hole that existed: ?patientId=B replaced the doctor's list instead of narrowing it.
    assertThat(worklist("B", doctor, true).getTotalElements()).isZero();
    verifyNoInteractions(studyRepo);
  }

  @Test
  void aDoctorWithoutAssignedPatientsSeesNothing_withOrWithoutAFilter() {
    UUID newcomer = UUID.randomUUID();
    when(grants.findByClinicianId(newcomer)).thenReturn(List.of());
    assertThat(worklist(null, newcomer, true).getTotalElements()).isZero();
    assertThat(worklist("A", newcomer, true).getTotalElements()).isZero();
    verifyNoInteractions(studyRepo);
  }

  @Test
  void aDoctorWithoutAUserIdSeesNothing() {
    assertThat(worklist(null, null, true).getTotalElements()).isZero();
    assertThat(worklist("A", null, true).getTotalElements()).isZero();
    verifyNoInteractions(studyRepo);
  }

  @Test
  void staffAreNotRestricted() {
    assertThat(worklist(null, UUID.randomUUID(), false).getTotalElements()).isEqualTo(1);
    assertThat(worklist("B", UUID.randomUUID(), false).getTotalElements()).isEqualTo(1);
  }
}
