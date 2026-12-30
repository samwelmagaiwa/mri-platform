package mnh.mri.dicom;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.clinician.entity.ClinicianPatientAccess;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.study.access.StudyAccessPolicy;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.restclient.RestTemplateBuilder;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

/**
 * The images proxy for a doctor limited to their assigned patients. Orthanc is deliberately unreachable (port 1): a request the policy lets through ends
 * as 502 "Orthanc unreachable", a request it refuses ends as 404 without any call being made. So 404 means "refused here".
 */
class DicomWebDoctorAccessTest {

  private static final String MINE = "1.2.826.0.1.1";
  private static final String OTHERS = "1.2.826.0.1.2";

  private final UUID doctor = UUID.randomUUID();
  private final StudyRepository studies = mock(StudyRepository.class);
  private final ClinicianPatientAccessRepository grants = mock(ClinicianPatientAccessRepository.class);
  private final AuditService audit = mock(AuditService.class);
  private final mnh.mri.dicomnode.RemoteCopyService copies = mock(mnh.mri.dicomnode.RemoteCopyService.class);
  private DicomWebProxyController proxy;

  @BeforeEach
  void doctorWithOnePatient() {
    var policy = new StudyAccessPolicy(grants, studies, true);
    proxy = new DicomWebProxyController(audit, policy, copies, new RestTemplateBuilder(), "http://127.0.0.1:1", "orthanc", "x");

    var access = new ClinicianPatientAccess();
    access.setClinicianId(doctor);
    access.setPatientId("A");
    when(grants.findByClinicianIdAndPatientId(any(), any())).thenReturn(Optional.empty());
    when(grants.findByClinicianIdAndPatientId(doctor, "A")).thenReturn(Optional.of(access));
    when(studies.findFirstByStudyInstanceUidAndDeletedAtIsNull(MINE)).thenReturn(Optional.of(study("A", MINE)));
    when(studies.findFirstByStudyInstanceUidAndDeletedAtIsNull(OTHERS)).thenReturn(Optional.of(study("B", OTHERS)));
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private static Study study(String patientId, String uid) {
    Study s = new Study();
    s.setId(UUID.randomUUID());
    s.setPatientId(patientId);
    s.setStudyInstanceUid(uid);
    return s;
  }

  private void signInAs(String... roles) {
    var authorities = java.util.Arrays.stream(roles).map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList();
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(doctor, null, authorities));
  }

  private int status(String method, String path, String... params) {
    var request = new MockHttpServletRequest(method, "/api/v1/dicomweb" + path);
    for (int i = 0; i < params.length; i += 2) {
      request.addParameter(params[i], params[i + 1]);
    }
    return proxy.proxy(request).getStatusCode().value();
  }

  private static final int REFUSED = 404;
  private static final int PASSED_TO_ORTHANC = 502;

  @Test
  void aDoctorReadsTheImagesOfTheirOwnPatientsStudy() {
    signInAs("CLINICIAN");
    for (String path : List.of("/studies/" + MINE + "/series", "/studies/" + MINE + "/series/1.2/metadata",
        "/studies/" + MINE + "/series/1.2/instances/1.3/frames/1", "/studies/" + MINE + "/series/1.2/instances/1.3/rendered")) {
      assertThat(status("GET", path)).as(path).isEqualTo(PASSED_TO_ORTHANC);
    }
    assertThat(status("GET", "/studies", "StudyInstanceUID", MINE, "includefield", "00100040")).isEqualTo(PASSED_TO_ORTHANC);
  }

  @Test
  void aDoctorCannotReadAnotherPatientsImages_byPathOrBySearch() {
    signInAs("CLINICIAN");
    assertThat(status("GET", "/studies/" + OTHERS + "/series")).isEqualTo(REFUSED);
    assertThat(status("GET", "/studies/" + OTHERS + "/series/1.2/instances/1.3/frames/1")).isEqualTo(REFUSED);
    assertThat(status("GET", "/studies", "StudyInstanceUID", OTHERS)).isEqualTo(REFUSED);
    assertThat(status("GET", "/studies/9.9.9/series")).as("a study the platform does not know").isEqualTo(REFUSED);
  }

  @Test
  void aDoctorCannotListOrSearchAcrossStudies() {
    signInAs("CLINICIAN");
    assertThat(status("GET", "/studies")).isEqualTo(REFUSED);
    assertThat(status("GET", "/studies", "PatientID", "B")).isEqualTo(REFUSED);
    assertThat(status("GET", "/series")).isEqualTo(REFUSED);
    assertThat(status("GET", "/instances")).isEqualTo(REFUSED);
    assertThat(status("GET", "/studies", "StudyInstanceUID", MINE, "StudyInstanceUID", OTHERS)).as("one of mine, one not").isEqualTo(REFUSED);
    assertThat(status("GET", "/studies", "StudyInstanceUID", MINE + "\\" + OTHERS)).isEqualTo(REFUSED);
    assertThat(status("GET", "/studies", "StudyInstanceUID", MINE, "0020000D", OTHERS)).isEqualTo(REFUSED);
  }

  @Test
  void aDoctorCannotWriteThroughTheProxy() {
    signInAs("CLINICIAN");
    assertThat(status("POST", "/studies")).isEqualTo(REFUSED);
    assertThat(status("POST", "/studies/" + MINE)).isEqualTo(REFUSED);
    assertThat(status("OPTIONS", "/studies/" + MINE + "/series")).isEqualTo(REFUSED);
    assertThat(status("DELETE", "/studies/" + MINE)).isEqualTo(REFUSED);
  }

  @Test
  void aDoctorCannotSlipPastTheCheckWithEscapedOrOddPaths() {
    signInAs("CLINICIAN");
    for (String path : List.of("/studies/" + MINE + "/../" + OTHERS + "/series", "/studies/" + MINE + "/%2e%2e/" + OTHERS,
        "/studies/" + MINE + "/%2E%2e/" + OTHERS, "/studies/" + MINE + "\\..\\" + OTHERS, "/studies//" + OTHERS,
        "/studies/" + MINE + "x/series", "/studies/*/series")) {
      // Dot-dot and escaped dot-dot are turned away by the proxy's own path check (400); anything else odd, by the doctor check (404).
      assertThat(status("GET", path)).as(path).isIn(400, REFUSED);
    }
  }

  @Test
  void staffAreNotAffected() {
    for (String role : List.of("RADIOLOGIST", "TECHNICIAN", "ADMIN")) {
      signInAs(role);
      assertThat(status("GET", "/studies")).as(role + " search").isEqualTo(PASSED_TO_ORTHANC);
      assertThat(status("GET", "/studies/" + OTHERS + "/series")).as(role + " other study").isEqualTo(PASSED_TO_ORTHANC);
    }
  }

  @Test
  void aDoctorWhoIsAlsoStaffIsNotAffected() {
    signInAs("CLINICIAN", "TECHNICIAN");
    assertThat(status("GET", "/studies/" + OTHERS + "/series")).isEqualTo(PASSED_TO_ORTHANC);
  }

  @Test
  void theDoctorsRefusalsNeverReachOrthancOrTheAuditLog() {
    signInAs("CLINICIAN");
    status("GET", "/studies/" + OTHERS + "/series");
    status("POST", "/studies");
    verifyNoInteractions(audit);
  }

  @Test
  void aTemporaryCopyIsBroughtBackOnlyForWhoMaySeeTheStudy() {
    signInAs("CLINICIAN");

    assertThat(status("GET", "/studies/" + MINE + "/series")).isEqualTo(502);
    assertThat(status("GET", "/studies/" + OTHERS + "/series")).isEqualTo(404);

    org.mockito.Mockito.verify(copies).ensure(MINE, doctor);
    org.mockito.Mockito.verifyNoMoreInteractions(copies);
  }

  @Test
  void storingImagesDoesNotFetchAnything() {
    signInAs("RADIOLOGIST");

    status("POST", "/studies/" + MINE);

    org.mockito.Mockito.verifyNoInteractions(copies);
  }
}
