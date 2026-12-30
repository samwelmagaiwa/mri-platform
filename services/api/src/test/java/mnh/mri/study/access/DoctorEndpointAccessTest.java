package mnh.mri.study.access;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.analysis.AnalysisJobController;
import mnh.mri.analysis.AnalysisJobService;
import mnh.mri.analysis.dto.AnalysisJobDto;
import mnh.mri.assignment.AssignmentController;
import mnh.mri.assignment.AssignmentService;
import mnh.mri.clinician.entity.ClinicianPatientAccess;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.critical.CriticalResultController;
import mnh.mri.critical.CriticalResultService;
import mnh.mri.report.pdf.PdfReportService;
import mnh.mri.report.ReportController;
import mnh.mri.report.ReportService;
import mnh.mri.report.dto.ReportDto;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.study.StudyController;
import mnh.mri.study.StudyService;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatusCode;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.server.ResponseStatusException;

/**
 * What a signed-in doctor gets from each endpoint that returns study data when the hospital limits doctors to their
 * assigned patients, with the real access policy and mocked services: their own patient's study and signed report yes,
 * everything else "not found".
 */
class DoctorEndpointAccessTest {

  private final UUID doctor = UUID.randomUUID();
  private final StudyRepository studies = mock(StudyRepository.class);
  private final ClinicianPatientAccessRepository grants = mock(ClinicianPatientAccessRepository.class);
  private final StudyAccessPolicy policy = new StudyAccessPolicy(grants, studies, true);

  private final StudyService studyService = mock(StudyService.class);
  private final ReportService reportService = mock(ReportService.class);
  private final AnalysisJobService jobService = mock(AnalysisJobService.class);
  private final CriticalResultService criticalService = mock(CriticalResultService.class);
  private final AssignmentService assignmentService = mock(AssignmentService.class);

  private final StudyController studyController = new StudyController(studyService, policy);
  private final ReportController reportController = new ReportController(
      reportService, mock(PdfReportService.class), policy, mock(mnh.mri.report.lock.ReportLockService.class));
  private final AnalysisJobController analysisController =
      new AnalysisJobController(jobService, mock(mnh.mri.aimodel.AiModelService.class), policy,
          mock(mnh.mri.dicomnode.RemoteCopyService.class));
  private final CriticalResultController criticalController = new CriticalResultController(criticalService, policy);
  private final AssignmentController assignmentController = new AssignmentController(assignmentService, policy);

  private Study mine;
  private Study theirs;

  @BeforeEach
  void onePatientAssigned() {
    mine = study("A");
    theirs = study("B");
    var access = new ClinicianPatientAccess();
    access.setClinicianId(doctor);
    access.setPatientId("A");
    when(grants.findByClinicianIdAndPatientId(any(), any())).thenReturn(Optional.empty());
    when(grants.findByClinicianIdAndPatientId(doctor, "A")).thenReturn(Optional.of(access));
    when(studies.findById(mine.getId())).thenReturn(Optional.of(mine));
    when(studies.findById(theirs.getId())).thenReturn(Optional.of(theirs));
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private static Study study(String patientId) {
    Study s = new Study();
    s.setId(UUID.randomUUID());
    s.setPatientId(patientId);
    return s;
  }

  private void signInAs(String... roles) {
    var authorities = java.util.Arrays.stream(roles).map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList();
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(doctor, null, authorities));
  }

  private static ReportDto report(UUID studyId, ReportStatus status) {
    return new ReportDto(UUID.randomUUID(), studyId, UUID.randomUUID(), "dr.radiology", status, 1, "findings", "impression",
        status == ReportStatus.SIGNED ? Instant.now() : null, Instant.now(), Instant.now(), List.of());
  }

  private static void assertNotFound(Runnable call) {
    assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
        e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
  }

  // ── Study ────────────────────────────────────────────────────────────────

  @Test
  void aDoctorOpensTheirPatientsStudy() {
    signInAs("CLINICIAN");
    studyController.getStudy(mine.getId());
    verify(studyService).getStudy(mine.getId());
  }

  @Test
  void aDoctorGetsNotFoundForAnotherPatientsStudy_andTheServiceIsNeverAsked() {
    signInAs("CLINICIAN");
    assertNotFound(() -> studyController.getStudy(theirs.getId()));
    assertNotFound(() -> studyController.getStudy(UUID.randomUUID()));
    verifyNoInteractions(studyService);
  }

  @Test
  void radiologyStaffOpenAnyStudy() {
    signInAs("RADIOLOGIST");
    studyController.getStudy(theirs.getId());
    verify(studyService).getStudy(theirs.getId());
  }

  @Test
  void theWorklistIsAskedForADoctorsOwnPatientsOnly_andNotForStaff() {
    var pageable = PageRequest.of(0, 25);
    Authentication doctorAuth = new UsernamePasswordAuthenticationToken(doctor, null, List.of(new SimpleGrantedAuthority("ROLE_CLINICIAN")));
    studyController.getWorklist(null, null, null, null, null, "B", null, null, pageable, doctorAuth);
    verify(studyService).getWorklist(any(), any(), any(), any(), any(), eq("B"), any(), any(), eq(doctor), eq(true), eq(pageable));

    Authentication staff = new UsernamePasswordAuthenticationToken(doctor, null, List.of(new SimpleGrantedAuthority("ROLE_TECHNICIAN")));
    studyController.getWorklist(null, null, null, null, null, null, null, null, pageable, staff);
    verify(studyService).getWorklist(any(), any(), any(), any(), any(), any(), any(), any(), eq(doctor), eq(false), eq(pageable));
  }

  // ── Report ───────────────────────────────────────────────────────────────

  @Test
  void aDoctorReadsTheSignedReportOfTheirPatient() {
    signInAs("CLINICIAN");
    ReportDto signed = report(mine.getId(), ReportStatus.SIGNED);
    when(reportService.findReport(mine.getId())).thenReturn(Optional.of(signed));

    var response = reportController.getReport(mine.getId());

    assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(response.getBody()).isEqualTo(signed);
  }

  @Test
  void aDoctorNeverSeesTheRadiologistsUnsignedDraft() {
    signInAs("CLINICIAN");
    when(reportService.findReport(mine.getId())).thenReturn(Optional.of(report(mine.getId(), ReportStatus.DRAFT)));

    var response = reportController.getReport(mine.getId());

    assertThat(response.getStatusCode()).isEqualTo(HttpStatusCode.valueOf(204));
    assertThat(response.getBody()).isNull();
  }

  @Test
  void theRadiologistStillSeesTheirDraft() {
    signInAs("RADIOLOGIST");
    ReportDto draft = report(theirs.getId(), ReportStatus.DRAFT);
    when(reportService.findReport(theirs.getId())).thenReturn(Optional.of(draft));

    assertThat(reportController.getReport(theirs.getId()).getBody()).isEqualTo(draft);
  }

  @Test
  void aDoctorGetsNotFoundForAnotherPatientsReportAndPdf() {
    signInAs("CLINICIAN");
    assertNotFound(() -> reportController.getReport(theirs.getId()));
    assertNotFound(() -> reportController.downloadPdf(theirs.getId(), false, new org.springframework.mock.web.MockHttpServletRequest()));
    verifyNoInteractions(reportService);
  }

  // ── AI results, critical results, assignment ─────────────────────────────

  @Test
  void aDoctorGetsNotFoundForAnotherPatientsAiResults() {
    signInAs("CLINICIAN");
    UUID job = UUID.randomUUID();
    assertNotFound(() -> analysisController.getLatestJob(theirs.getId()));
    assertNotFound(() -> analysisController.getRegions(theirs.getId(), job));
    verifyNoInteractions(jobService);
  }

  @Test
  void aDoctorReadsTheAiResultsOfTheirPatient_throughTheStudyInTheUrl() {
    signInAs("CLINICIAN");
    UUID job = UUID.randomUUID();
    when(jobService.getLatestJob(mine.getId())).thenReturn(mock(AnalysisJobDto.class));

    analysisController.getLatestJob(mine.getId());
    analysisController.getRegions(mine.getId(), job);

    verify(jobService).getLatestJob(mine.getId());
    verify(jobService).getRegions(mine.getId(), job); // the service checks the job belongs to this study
  }

  @Test
  void aDoctorGetsNotFoundForAnotherPatientsCriticalResultsAndAssignment() {
    signInAs("CLINICIAN");
    assertNotFound(() -> criticalController.forStudy(theirs.getId()));
    assertNotFound(() -> assignmentController.getActiveAssignment(theirs.getId()));
    verifyNoInteractions(criticalService, assignmentService);

    criticalController.forStudy(mine.getId());
    verify(criticalService).forStudy(mine.getId());
  }

  @Test
  void aDoctorWhoIsAlsoStaffIsNotRestricted() {
    signInAs("CLINICIAN", "TECHNICIAN");
    studyController.getStudy(theirs.getId());
    verify(studyService).getStudy(theirs.getId());
    verify(studies, never()).findById(theirs.getId()); // no lookup: staff are not checked
  }

  @Test
  void aDoctorWithNoAssignedPatientsSeesNothing() {
    UUID newcomer = UUID.randomUUID();
    SecurityContextHolder.getContext().setAuthentication(
        new UsernamePasswordAuthenticationToken(newcomer, null, List.of(new SimpleGrantedAuthority("ROLE_CLINICIAN"))));
    when(grants.findByClinicianIdAndPatientId(eq(newcomer), any())).thenReturn(Optional.empty());

    assertNotFound(() -> studyController.getStudy(mine.getId()));
    assertNotFound(() -> reportController.getReport(mine.getId()));
    verify(studyService, never()).getStudy(any());
    verify(reportService, never()).findReport(any());
  }
}
