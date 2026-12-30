package mnh.mri.study.access;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.dicom.DicomWebProxyController;
import mnh.mri.report.ReportController;
import mnh.mri.report.ReportService;
import mnh.mri.report.dto.ReportDto;
import mnh.mri.report.entity.ReportStatus;
import mnh.mri.report.pdf.PdfReportService;
import mnh.mri.study.StudyController;
import mnh.mri.study.StudyService;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.restclient.RestTemplateBuilder;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatusCode;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

/**
 * The hospital's default: a doctor (role CLINICIAN, read-only) sees every patient's studies and images, with nobody
 * assigned to them. Only the radiologist's unsigned draft stays hidden from doctors.
 */
class DoctorSeesAllByDefaultTest {

  private final UUID doctor = UUID.randomUUID();
  private final StudyRepository studies = mock(StudyRepository.class);
  private final ClinicianPatientAccessRepository grants = mock(ClinicianPatientAccessRepository.class);
  /** The default: the setting that limits doctors to their patients is off. */
  private final StudyAccessPolicy policy = new StudyAccessPolicy(grants, studies, false);

  private final StudyService studyService = mock(StudyService.class);
  private final ReportService reportService = mock(ReportService.class);
  private final StudyController studyController = new StudyController(studyService, policy);
  private final ReportController reportController = new ReportController(
      reportService, mock(PdfReportService.class), policy, mock(mnh.mri.report.lock.ReportLockService.class));

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private Authentication signInAs(String... roles) {
    var authorities = java.util.Arrays.stream(roles).map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList();
    var auth = new UsernamePasswordAuthenticationToken(doctor, null, authorities);
    SecurityContextHolder.getContext().setAuthentication(auth);
    return auth;
  }

  private static ReportDto report(UUID studyId, ReportStatus status) {
    return new ReportDto(UUID.randomUUID(), studyId, UUID.randomUUID(), "dr.radiology", status, 1, "findings", "impression",
        status == ReportStatus.SIGNED ? Instant.now() : null, Instant.now(), Instant.now(), List.of());
  }

  @Test
  void aDoctorIsNotHeldToAssignedPatients_butIsStillRecognisedAsADoctor() {
    Authentication me = signInAs("CLINICIAN");
    assertThat(policy.isClinicianOnly(me)).isFalse();
    assertThat(policy.isDoctor(me)).isTrue();
    assertThat(policy.mayViewPatient(me, "ANY-PATIENT")).isTrue();
    assertThat(policy.mayViewStudyUid(me, "1.2.3")).isTrue();
    verifyNoInteractions(grants, studies); // nobody has to be assigned, and nothing is looked up
  }

  @Test
  void aDoctorOpensAnyStudyWithoutAnAssignment() {
    signInAs("CLINICIAN");
    UUID anyStudy = UUID.randomUUID();

    studyController.getStudy(anyStudy);

    verify(studyService).getStudy(anyStudy);
    verifyNoInteractions(grants, studies);
  }

  @Test
  void theDoctorsWorklistIsNotLimitedToTheirPatients() {
    var pageable = PageRequest.of(0, 25);
    Authentication me = signInAs("CLINICIAN");

    studyController.getWorklist(null, null, null, null, null, "SOMEONE-ELSE", null, null, pageable, me);

    verify(studyService).getWorklist(any(), any(), any(), any(), any(), eq("SOMEONE-ELSE"), any(), any(), eq(doctor), eq(false), eq(pageable));
  }

  @Test
  void aDoctorReadsTheSignedReport_butNeverTheUnsignedDraft() {
    signInAs("CLINICIAN");
    UUID signedStudy = UUID.randomUUID();
    UUID draftStudy = UUID.randomUUID();
    ReportDto signed = report(signedStudy, ReportStatus.SIGNED);
    when(reportService.findReport(signedStudy)).thenReturn(Optional.of(signed));
    when(reportService.findReport(draftStudy)).thenReturn(Optional.of(report(draftStudy, ReportStatus.DRAFT)));

    assertThat(reportController.getReport(signedStudy).getBody()).isEqualTo(signed);
    var draft = reportController.getReport(draftStudy);
    assertThat(draft.getStatusCode()).isEqualTo(HttpStatusCode.valueOf(204));
    assertThat(draft.getBody()).isNull();
  }

  @Test
  void theRadiologistStillSeesTheirDraft() {
    signInAs("RADIOLOGIST");
    UUID study = UUID.randomUUID();
    ReportDto draft = report(study, ReportStatus.DRAFT);
    when(reportService.findReport(study)).thenReturn(Optional.of(draft));

    assertThat(reportController.getReport(study).getBody()).isEqualTo(draft);
  }

  @Test
  void aDoctorReadsAnyStudysImages_butCannotStoreAnything() {
    // Orthanc is unreachable on purpose (port 1): a request let through ends as 502, a refusal as 403.
    var proxy = new DicomWebProxyController(mock(AuditService.class), policy, mock(mnh.mri.dicomnode.RemoteCopyService.class), new RestTemplateBuilder(), "http://127.0.0.1:1", "orthanc", "x");
    signInAs("CLINICIAN");

    for (String path : List.of("/studies/1.2.3/series", "/studies/9.9.9/series/1.1/metadata", "/studies")) {
      assertThat(proxy.proxy(new MockHttpServletRequest("GET", "/api/v1/dicomweb" + path)).getStatusCode().value())
          .as("GET " + path).isEqualTo(502);
    }
    // A doctor is read-only: the existing rule for storing DICOM refuses them.
    assertThat(proxy.proxy(new MockHttpServletRequest("POST", "/api/v1/dicomweb/studies/1.2.3")).getStatusCode().value()).isEqualTo(403);
  }
}
