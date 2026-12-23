package mnh.mri.his.external;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

/** The day's radiology orders list every patient: a doctor with a few assigned patients must not read them. */
class ExternalWorklistRolesTest {

  @Configuration
  @EnableMethodSecurity(prePostEnabled = true)
  static class Config {
    @Bean ExternalWorklistController controller() { return new ExternalWorklistController(Optional.empty()); }
  }

  private static AnnotationConfigApplicationContext ctx;

  @BeforeAll
  static void start() {
    ctx = new AnnotationConfigApplicationContext(Config.class);
  }

  @AfterAll
  static void stop() {
    ctx.close();
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private ExternalWorklistController as(String... roles) {
    var authorities = java.util.Arrays.stream(roles).map(r -> new SimpleGrantedAuthority("ROLE_" + r)).toList();
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(UUID.randomUUID(), null, authorities));
    return ctx.getBean(ExternalWorklistController.class);
  }

  @Test
  void aDoctorIsRefused() {
    assertThatThrownBy(() -> as("CLINICIAN").getExternalWorklist(null)).isInstanceOf(AccessDeniedException.class);
    assertThatThrownBy(() -> as("CLINICIAN", "ML_ENGINEER").getExternalWorklist(null)).isInstanceOf(AccessDeniedException.class);
  }

  @Test
  void everyoneElseKeepsTheirAccess() {
    for (String[] roles : new String[][] {{"ADMIN"}, {"RADIOLOGIST"}, {"TECHNICIAN"}, {"RADIOLOGY_HOD"}, {"ML_ENGINEER"},
        {"CLINICIAN", "TECHNICIAN"}, {"CLINICIAN", "RADIOLOGIST"}}) {
      assertThat(as(roles).getExternalWorklist(null).getStatusCode().is2xxSuccessful()).as(String.join("+", roles)).isTrue();
    }
  }
}
