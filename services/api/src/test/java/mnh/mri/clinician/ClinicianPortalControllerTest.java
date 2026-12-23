package mnh.mri.clinician;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.Role;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.clinician.dto.GrantAccessRequest;
import mnh.mri.clinician.entity.ClinicianPatientAccess;
import mnh.mri.clinician.repository.ClinicianPatientAccessRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** The administrator's side of the doctor portal: which patient IDs a doctor is allowed to see. */
class ClinicianPortalControllerTest {

  private final ClinicianPatientAccessRepository access = mock(ClinicianPatientAccessRepository.class);
  private final UserRepository users = mock(UserRepository.class);
  private final AuditService audit = mock(AuditService.class);
  private final ClinicianPortalController controller = new ClinicianPortalController(access, users, audit);
  private final UUID admin = UUID.randomUUID();
  private final UUID doctor = UUID.randomUUID();

  private static User userWith(UUID id, String... roles) {
    User u = new User();
    u.setId(id);
    for (String r : roles) {
      u.getRoles().add(new Role(r));
    }
    return u;
  }

  @BeforeEach
  void aDoctorExists() {
    when(users.findById(doctor)).thenReturn(Optional.of(userWith(doctor, "CLINICIAN")));
    when(access.save(any())).thenAnswer(inv -> inv.getArgument(0));
    when(access.findByClinicianIdAndPatientId(any(), any())).thenReturn(Optional.empty());
  }

  private static void assertStatus(Runnable call, HttpStatus expected) {
    assertThatThrownBy(call::run).isInstanceOfSatisfying(ResponseStatusException.class,
        e -> assertThat(e.getStatusCode()).isEqualTo(expected));
  }

  @Test
  void grantsAPatientToADoctor_andRecordsWhoDidIt() {
    var dto = controller.grantAccess(new GrantAccessRequest(doctor, "X000001"), admin).getBody();

    assertThat(dto.patientId()).isEqualTo("X000001");
    ArgumentCaptor<ClinicianPatientAccess> saved = ArgumentCaptor.forClass(ClinicianPatientAccess.class);
    verify(access).save(saved.capture());
    assertThat(saved.getValue().getClinicianId()).isEqualTo(doctor);
    assertThat(saved.getValue().getGrantedBy()).isEqualTo(admin);
    verify(audit).log(any(), any(), any(), any(), any(), any(), any());
  }

  @Test
  void storesThePatientIdWithoutSurroundingSpaces_soItMatchesTheStudy() {
    controller.grantAccess(new GrantAccessRequest(doctor, "  X000001 "), admin);

    ArgumentCaptor<ClinicianPatientAccess> saved = ArgumentCaptor.forClass(ClinicianPatientAccess.class);
    verify(access).save(saved.capture());
    assertThat(saved.getValue().getPatientId()).isEqualTo("X000001");
    verify(access).findByClinicianIdAndPatientId(doctor, "X000001"); // the duplicate check uses the same trimmed value
  }

  @Test
  void aPatientIdOfOnlySpacesIsRefused() {
    assertStatus(() -> controller.grantAccess(new GrantAccessRequest(doctor, "   "), admin), HttpStatus.BAD_REQUEST);
    verify(access, never()).save(any());
  }

  @Test
  void onlyADoctorCanBeGivenPatients() {
    UUID tech = UUID.randomUUID();
    when(users.findById(tech)).thenReturn(Optional.of(userWith(tech, "TECHNICIAN")));
    assertStatus(() -> controller.grantAccess(new GrantAccessRequest(tech, "X000001"), admin), HttpStatus.BAD_REQUEST);

    UUID nobody = UUID.randomUUID();
    when(users.findById(nobody)).thenReturn(Optional.empty());
    assertStatus(() -> controller.grantAccess(new GrantAccessRequest(nobody, "X000001"), admin), HttpStatus.NOT_FOUND);
    verify(access, never()).save(any());
  }

  @Test
  void theSameGrantTwiceIsAConflict() {
    when(access.findByClinicianIdAndPatientId(doctor, "X000001")).thenReturn(Optional.of(new ClinicianPatientAccess()));
    assertStatus(() -> controller.grantAccess(new GrantAccessRequest(doctor, " X000001"), admin), HttpStatus.CONFLICT);
    verify(access, never()).save(any());
  }

  @Test
  void revokingARemovedGrantIsNotFound_andRevokingOneDeletesIt() {
    UUID id = UUID.randomUUID();
    when(access.findById(id)).thenReturn(Optional.empty());
    assertStatus(() -> controller.revokeAccess(id, admin), HttpStatus.NOT_FOUND);

    var grant = new ClinicianPatientAccess();
    grant.setClinicianId(doctor);
    grant.setPatientId("X000001");
    UUID existing = UUID.randomUUID();
    when(access.findById(existing)).thenReturn(Optional.of(grant));
    assertThat(controller.revokeAccess(existing, admin).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    verify(access).delete(grant);
  }
}
