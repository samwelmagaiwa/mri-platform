package mnh.mri.study;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.List;
import java.util.UUID;
import mnh.mri.study.access.StudyAccessPolicy;
import mnh.mri.study.correction.StudyCorrectionController;
import mnh.mri.study.correction.StudyCorrectionService;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.AuthenticationCredentialsNotFoundException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

/**
 * Runs the real {@code @PreAuthorize} rules of the study controllers for every role, in-process.
 *
 * <p>The controllers are wrapped by Spring's method security exactly as in the application (the same
 * {@code @EnableMethodSecurity(prePostEnabled = true)} as SecurityConfig) with their services replaced by mocks, so
 * "refused" means the controller body, and therefore the service, was never reached. Authorities are built the way
 * JwtAuthFilter builds them from the token's roles: {@code ROLE_<role>}.
 */
class StudyDeletionRolesTest {

  @Configuration
  @EnableMethodSecurity(prePostEnabled = true)
  static class MethodSecurityOnly {
    @Bean StudyService studyService() { return Mockito.mock(StudyService.class); }
    @Bean StudyAccessPolicy studyAccessPolicy() { return Mockito.mock(StudyAccessPolicy.class); }
    @Bean StudyController studyController(StudyService s, StudyAccessPolicy access) { return new StudyController(s, access); }
    @Bean StudyCorrectionService correctionService() { return Mockito.mock(StudyCorrectionService.class); }
    @Bean StudyCorrectionController correctionController(StudyCorrectionService s) { return new StudyCorrectionController(s); }
  }

  /** Roles of this system, plus look-alikes that a sloppy check (prefix, case, contains) would let through. */
  private static final List<String> NOT_ADMIN = List.of(
      "RADIOLOGIST", "TECHNICIAN", "CLINICIAN",
      "ADMINISTRATOR", "SUPERADMIN", "ADMIN_VIEWER", "admin", "Admin", "ROLE_ADMIN", "");

  private static AnnotationConfigApplicationContext ctx;
  private StudyController studies;
  private StudyService studyService;
  private StudyCorrectionController corrections;
  private StudyCorrectionService correctionService;
  private final UUID id = UUID.randomUUID();

  @BeforeAll
  static void start() {
    ctx = new AnnotationConfigApplicationContext(MethodSecurityOnly.class);
  }

  @AfterAll
  static void stop() {
    ctx.close();
  }

  @BeforeEach
  void beans() {
    studies = ctx.getBean(StudyController.class);
    studyService = ctx.getBean(StudyService.class);
    corrections = ctx.getBean(StudyCorrectionController.class);
    correctionService = ctx.getBean(StudyCorrectionService.class);
    reset(studyService, correctionService);
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private static void signInWith(String... roles) {
    var authorities = java.util.Arrays.stream(roles).map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList();
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(UUID.randomUUID(), null, authorities));
  }

  // ── Administrator ────────────────────────────────────────────────────────

  @Test
  void admin_mayHideRestoreAndPermanentlyDelete() {
    signInWith("ADMIN");

    studies.softDelete(id);
    studies.restore(id);
    studies.deleteStudy(id);

    verify(studyService).softDelete(id);
    verify(studyService).restore(id);
    verify(studyService).deleteStudy(id);
  }

  @Test
  void admin_amongSeveralRoles_isStillAllowed() {
    signInWith("CLINICIAN", "ADMIN");
    studies.deleteStudy(id);
    verify(studyService).deleteStudy(id);
  }

  // ── Everyone else ────────────────────────────────────────────────────────

  @Test
  void everyOtherRole_isRefusedOnAllThreeEndpoints_andNothingReachesTheService() {
    for (String role : NOT_ADMIN) {
      signInWith(role);
      assertThatThrownBy(() -> studies.softDelete(id)).as("soft-delete as '%s'", role).isInstanceOf(AccessDeniedException.class);
      assertThatThrownBy(() -> studies.restore(id)).as("restore as '%s'", role).isInstanceOf(AccessDeniedException.class);
      assertThatThrownBy(() -> studies.deleteStudy(id)).as("permanent delete as '%s'", role).isInstanceOf(AccessDeniedException.class);
    }
    verifyNoInteractions(studyService);
  }

  @Test
  void aUserWithSeveralNonAdminRoles_isRefused() {
    signInWith("RADIOLOGIST", "TECHNICIAN", "CLINICIAN");
    assertThatThrownBy(() -> studies.deleteStudy(id)).isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> studies.softDelete(id)).isInstanceOf(AccessDeniedException.class);
    verifyNoInteractions(studyService);
  }

  @Test
  void aSignedInUserWithNoRoles_isRefused() {
    signInWith();
    assertThatThrownBy(() -> studies.softDelete(id)).isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> studies.deleteStudy(id)).isInstanceOf(AccessDeniedException.class);
    verifyNoInteractions(studyService);
  }

  @Test
  void nobodySignedIn_isRefused() {
    for (Runnable call : List.<Runnable>of(() -> studies.softDelete(id), () -> studies.restore(id), () -> studies.deleteStudy(id))) {
      assertThatThrownBy(call::run).isInstanceOfAny(AuthenticationCredentialsNotFoundException.class, AccessDeniedException.class);
    }
    verifyNoInteractions(studyService);
  }

  // ── Corrections (merge retires the merged-away record) ───────────────────

  @Test
  void corrections_areRefusedToDoctorsAndClinicians() {
    for (String role : List.of("RADIOLOGIST", "CLINICIAN", "ADMINISTRATOR", "admin")) {
      signInWith(role);
      assertThatThrownBy(() -> corrections.merge(id, null)).as("merge as '%s'", role).isInstanceOf(AccessDeniedException.class);
      assertThatThrownBy(() -> corrections.split(id, null)).as("split as '%s'", role).isInstanceOf(AccessDeniedException.class);
      assertThatThrownBy(() -> corrections.correctPatient(id, null)).as("correct patient as '%s'", role).isInstanceOf(AccessDeniedException.class);
    }
    verifyNoInteractions(correctionService);
  }

  @Test
  void correctionHistory_isNotForClinicians_butIsForTheStaffWhoCorrect() {
    signInWith("CLINICIAN");
    assertThatThrownBy(() -> corrections.history(id)).isInstanceOf(AccessDeniedException.class);
    verifyNoInteractions(correctionService);

    for (String role : List.of("ADMIN", "TECHNICIAN", "RADIOLOGIST")) {
      signInWith(role);
      assertThat(corrections.history(id)).as("history as %s", role).isEmpty(); // the mock answers; what matters is that it was reached
    }
    verify(correctionService, Mockito.times(3)).history(id);
  }
}
