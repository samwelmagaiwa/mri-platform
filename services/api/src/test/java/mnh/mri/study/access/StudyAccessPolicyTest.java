package mnh.mri.study.access;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.clinician.entity.ClinicianPatientAccess;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.server.ResponseStatusException;

/** The policy with the hospital setting "limit doctors to their assigned patients" switched on. */
class StudyAccessPolicyTest {

  private final ClinicianPatientAccessRepository grants = mock(ClinicianPatientAccessRepository.class);
  private final StudyRepository studies = mock(StudyRepository.class);
  private final StudyAccessPolicy policy = new StudyAccessPolicy(grants, studies, true);
  private final UUID doctor = UUID.randomUUID();

  @BeforeEach
  void grantPatientA() {
    var access = new ClinicianPatientAccess();
    access.setClinicianId(doctor);
    access.setPatientId("A");
    when(grants.findByClinicianIdAndPatientId(any(), any())).thenReturn(Optional.empty());
    when(grants.findByClinicianIdAndPatientId(doctor, "A")).thenReturn(Optional.of(access));
    when(grants.findByClinicianId(doctor)).thenReturn(List.of(access));
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private Authentication as(Object principal, String... roles) {
    var authorities = java.util.Arrays.stream(roles).map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList();
    return new UsernamePasswordAuthenticationToken(principal, null, authorities);
  }

  private Study studyOf(String patientId, boolean deleted) {
    Study s = new Study();
    s.setId(UUID.randomUUID());
    s.setPatientId(patientId);
    s.setStudyInstanceUid("1.2.3." + patientId);
    if (deleted) {
      s.setDeletedAt(Instant.now());
    }
    return s;
  }

  // ── Lists ────────────────────────────────────────────────────────────────

  @Test
  void theListFilterAnswersLikeTheSinglePatientCheck() {
    for (Authentication auth : List.of(as(doctor, "CLINICIAN"), as(doctor, "RADIOLOGIST"), as("not-an-id", "CLINICIAN"))) {
      var filter = policy.patientFilter(auth);
      for (String patient : java.util.Arrays.asList("A", "B", "a", "", "  ", null)) {
        assertThat(filter.test(patient)).as("%s %s", auth.getAuthorities(), patient)
            .isEqualTo(policy.mayViewPatient(auth, patient));
      }
    }
  }

  // ── Who is restricted ────────────────────────────────────────────────────

  @Test
  void aDoctorWhoIsNotAlsoStaffIsRestricted() {
    assertThat(policy.isClinicianOnly(as(doctor, "CLINICIAN"))).isTrue();
    assertThat(policy.isClinicianOnly(as(doctor, "CLINICIAN", "SOME_OTHER_ROLE"))).isTrue();
  }

  @Test
  void radiologyStaffAreNeverRestricted_evenWithTheDoctorRoleToo() {
    for (String staff : List.of("ADMIN", "RADIOLOGIST", "TECHNICIAN", "RADIOLOGY_HOD")) {
      assertThat(policy.isClinicianOnly(as(doctor, staff))).as(staff).isFalse();
      assertThat(policy.isClinicianOnly(as(doctor, "CLINICIAN", staff))).as("CLINICIAN + " + staff).isFalse();
    }
  }

  @Test
  void usersWithoutTheDoctorRoleAreNotTreatedAsDoctors() {
    assertThat(policy.isClinicianOnly(as(doctor, "SOME_OTHER_ROLE"))).isFalse();
    assertThat(policy.isClinicianOnly(as(doctor))).isFalse();
    assertThat(policy.isClinicianOnly(null)).isFalse();
  }

  @Test
  void lookAlikeRoleNamesDoNotCountAsStaff() {
    // "CLINICIAN" plus a role that merely contains or resembles a staff role stays restricted.
    assertThat(policy.isClinicianOnly(as(doctor, "CLINICIAN", "ADMINISTRATOR"))).isTrue();
    assertThat(policy.isClinicianOnly(as(doctor, "CLINICIAN", "admin"))).isTrue();
  }

  // ── Patients ─────────────────────────────────────────────────────────────

  @Test
  void aDoctorSeesAssignedPatientsOnly() {
    Authentication me = as(doctor, "CLINICIAN");
    assertThat(policy.mayViewPatient(me, "A")).isTrue();
    assertThat(policy.mayViewPatient(me, "B")).isFalse();
    assertThat(policy.mayViewPatient(me, null)).isFalse();
    assertThat(policy.mayViewPatient(me, "  ")).isFalse();
  }

  @Test
  void aDoctorWhosePrincipalIsNotAUserIdSeesNothing() {
    assertThat(policy.mayViewPatient(as("someone", "CLINICIAN"), "A")).isFalse();
  }

  @Test
  void staffSeeEveryPatient() {
    assertThat(policy.mayViewPatient(as(UUID.randomUUID(), "RADIOLOGIST"), "B")).isTrue();
  }

  @Test
  void aDeletedStudyIsNeverVisibleToADoctor_evenForAnAssignedPatient() {
    Authentication me = as(doctor, "CLINICIAN");
    assertThat(policy.mayViewStudy(me, studyOf("A", false))).isTrue();
    assertThat(policy.mayViewStudy(me, studyOf("A", true))).isFalse();
    assertThat(policy.mayViewStudy(me, null)).isFalse();
  }

  // ── By study UID (the images proxy) ──────────────────────────────────────

  @Test
  void aDoctorMayOpenTheImagesOfAnAssignedPatientsStudyOnly() {
    Study mine = studyOf("A", false);
    Study other = studyOf("B", false);
    when(studies.findFirstByStudyInstanceUidAndDeletedAtIsNull(mine.getStudyInstanceUid())).thenReturn(Optional.of(mine));
    when(studies.findFirstByStudyInstanceUidAndDeletedAtIsNull(other.getStudyInstanceUid())).thenReturn(Optional.of(other));
    when(studies.findFirstByStudyInstanceUidAndDeletedAtIsNull("9.9.9")).thenReturn(Optional.empty());
    Authentication me = as(doctor, "CLINICIAN");

    assertThat(policy.mayViewStudyUid(me, mine.getStudyInstanceUid())).isTrue();
    assertThat(policy.mayViewStudyUid(me, other.getStudyInstanceUid())).isFalse();
    assertThat(policy.mayViewStudyUid(me, "9.9.9")).as("unknown to the platform").isFalse();
    assertThat(policy.mayViewStudyUid(me, null)).isFalse();
  }

  @Test
  void staffMayOpenAnyStudyUidWithoutALookup() {
    assertThat(policy.mayViewStudyUid(as(UUID.randomUUID(), "TECHNICIAN"), "1.2.3")).isTrue();
    verifyNoInteractions(studies);
  }

  // ── By study id (the REST endpoints) ─────────────────────────────────────

  @Test
  void requireStudy_letsADoctorThroughForAnAssignedPatient() {
    Study mine = studyOf("A", false);
    when(studies.findById(mine.getId())).thenReturn(Optional.of(mine));
    SecurityContextHolder.getContext().setAuthentication(as(doctor, "CLINICIAN"));

    assertThatCode(() -> policy.requireStudy(mine.getId())).doesNotThrowAnyException();
  }

  @Test
  void requireStudy_answersNotFoundNeverForbidden_soAStudyCannotBeProbedFor() {
    Study other = studyOf("B", false);
    Study deleted = studyOf("A", true);
    when(studies.findById(other.getId())).thenReturn(Optional.of(other));
    when(studies.findById(deleted.getId())).thenReturn(Optional.of(deleted));
    UUID unknown = UUID.randomUUID();
    when(studies.findById(unknown)).thenReturn(Optional.empty());
    SecurityContextHolder.getContext().setAuthentication(as(doctor, "CLINICIAN"));

    for (UUID id : new UUID[] {other.getId(), deleted.getId(), unknown, null}) {
      assertThatThrownBy(() -> policy.requireStudy(id)).as("study %s", id)
          .isInstanceOfSatisfying(ResponseStatusException.class,
              e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND));
    }
  }

  @Test
  void requireStudy_doesNotTouchTheDatabaseForStaff() {
    SecurityContextHolder.getContext().setAuthentication(as(UUID.randomUUID(), "RADIOLOGIST"));
    assertThatCode(() -> policy.requireStudy(UUID.randomUUID())).doesNotThrowAnyException();
    verifyNoInteractions(studies);
  }

  @Test
  void grantedPatientIds_listsTheDoctorsPatients() {
    assertThat(policy.grantedPatientIds(doctor)).containsExactly("A");
    assertThat(policy.grantedPatientIds(UUID.randomUUID())).isEmpty();
  }

  // ── The hospital's default: doctors are not limited ──────────────────────

  @Test
  void withTheLimitSwitchedOff_aDoctorIsRecognisedButNotRestricted() {
    var open = new StudyAccessPolicy(grants, studies, false);
    Authentication me = as(doctor, "CLINICIAN");

    assertThat(open.isDoctor(me)).isTrue();
    assertThat(open.isClinicianOnly(me)).isFalse();
    assertThat(open.mayViewPatient(me, "B")).isTrue();
    assertThat(open.mayViewStudyUid(me, "any.uid")).isTrue();
    SecurityContextHolder.getContext().setAuthentication(me);
    assertThatCode(() -> open.requireStudy(UUID.randomUUID())).doesNotThrowAnyException();
    verifyNoInteractions(studies);
  }

  @Test
  void aDoctorWhoIsAlsoStaffIsNotAdoctorForTheReportRule() {
    assertThat(policy.isDoctor(as(doctor, "CLINICIAN", "TECHNICIAN"))).isFalse();
    assertThat(policy.isDoctor(as(doctor, "RADIOLOGIST"))).isFalse();
  }
}
