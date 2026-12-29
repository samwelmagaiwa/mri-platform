package mnh.mri.backup;

import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;
import mnh.mri.common.GlobalExceptionHandler;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mockito;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.method.configuration.EnableMethodSecurity;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** Who may reach the backup endpoints, and that bad schedules never reach the service. */
class BackupAccessTest {

  @Configuration
  @EnableMethodSecurity(prePostEnabled = true)
  static class MethodSecurityOnly {
    @Bean BackupService backupService() { return Mockito.mock(BackupService.class); }
    @Bean BackupController backupController(BackupService s) { return new BackupController(s); }
  }

  private static final String VALID = """
      {"records":{"enabled":true,"frequency":"DAILY","time":"02:00","weekday":1,"monthDay":1},
       "images":{"enabled":true,"frequency":"MONTHLY","time":"03:00","weekday":1,"monthDay":28},
       "keepDays":365,"keepCount":6}""";

  private static AnnotationConfigApplicationContext ctx;
  private BackupService service;
  private MockMvc mvc;

  @BeforeAll
  static void start() {
    ctx = new AnnotationConfigApplicationContext(MethodSecurityOnly.class);
  }

  @AfterAll
  static void stop() {
    ctx.close();
  }

  @BeforeEach
  void setUp() {
    service = ctx.getBean(BackupService.class);
    Mockito.reset(service);
    mvc = MockMvcBuilders.standaloneSetup(ctx.getBean(BackupController.class))
        .setControllerAdvice(new GlobalExceptionHandler())
        .build();
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private static void signInWith(String role) {
    SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
        UUID.randomUUID(), null, List.of(new SimpleGrantedAuthority("ROLE_" + role))));
  }

  @ParameterizedTest
  @ValueSource(strings = {"RADIOLOGIST", "TECHNICIAN", "CLINICIAN", "HOD"})
  void onlyAnAdminReachesAnyBackupEndpoint(String role) throws Exception {
    signInWith(role);

    mvc.perform(get("/api/v1/admin/backups")).andExpect(status().isForbidden());
    mvc.perform(put("/api/v1/admin/backups/config").contentType(MediaType.APPLICATION_JSON).content(VALID))
        .andExpect(status().isForbidden());
    mvc.perform(post("/api/v1/admin/backups/runs").contentType(MediaType.APPLICATION_JSON)
        .content("{\"what\":\"ALL\"}")).andExpect(status().isForbidden());
    verifyNoInteractions(service);
  }

  @Test
  void anAdminMayReadSaveAndRun() throws Exception {
    signInWith("ADMIN");

    mvc.perform(get("/api/v1/admin/backups")).andExpect(status().isOk());
    mvc.perform(put("/api/v1/admin/backups/config").contentType(MediaType.APPLICATION_JSON).content(VALID))
        .andExpect(status().isOk());
    mvc.perform(post("/api/v1/admin/backups/runs").contentType(MediaType.APPLICATION_JSON)
        .content("{\"what\":\"RECORDS\"}")).andExpect(status().isAccepted());
  }

  @ParameterizedTest
  @ValueSource(strings = {
      "\"time\":\"25:00\"", "\"time\":\"2am\"", "\"monthDay\":31", "\"weekday\":0",
      "\"frequency\":\"HOURLY\"", "\"keepDays\":1", "\"keepCount\":0"})
  void aScheduleOutOfRangeIsRefused(String bad) throws Exception {
    signInWith("ADMIN");
    String name = bad.substring(0, bad.indexOf(':'));
    String body = VALID.replaceFirst(name + ":(\"[^\"]*\"|\\d+)", bad);

    mvc.perform(put("/api/v1/admin/backups/config").contentType(MediaType.APPLICATION_JSON).content(body))
        .andExpect(status().isBadRequest());
    verifyNoInteractions(service);
  }

  @Test
  void anUnknownScopeIsRefused() throws Exception {
    signInWith("ADMIN");

    mvc.perform(post("/api/v1/admin/backups/runs").contentType(MediaType.APPLICATION_JSON)
        .content("{\"what\":\"EVERYTHING\"}")).andExpect(status().isBadRequest());
    verifyNoInteractions(service);
  }
}
