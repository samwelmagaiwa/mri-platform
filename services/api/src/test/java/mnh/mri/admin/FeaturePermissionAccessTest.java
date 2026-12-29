package mnh.mri.admin;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Arrays;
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

/** Everyone reads their own roles' entries and nothing more; only an administrator reads or writes the whole matrix. */
class FeaturePermissionAccessTest {

  @Configuration
  @EnableMethodSecurity(prePostEnabled = true)
  static class MethodSecurityOnly {
    @Bean FeaturePermissionRepository repository() { return Mockito.mock(FeaturePermissionRepository.class); }
    @Bean FeaturePermissionService service(FeaturePermissionRepository repo) { return new FeaturePermissionService(repo); }
    @Bean FeaturePermissionController admin(FeaturePermissionService s) { return new FeaturePermissionController(s); }
    @Bean MyFeaturePermissionController mine(FeaturePermissionService s) { return new MyFeaturePermissionController(s); }
  }

  private static AnnotationConfigApplicationContext ctx;
  private FeaturePermissionRepository repo;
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
    repo = ctx.getBean(FeaturePermissionRepository.class);
    Mockito.reset(repo);
    mvc = MockMvcBuilders.standaloneSetup(
            ctx.getBean(FeaturePermissionController.class), ctx.getBean(MyFeaturePermissionController.class))
        .setControllerAdvice(new GlobalExceptionHandler())
        .build();
  }

  @AfterEach
  void signOut() {
    SecurityContextHolder.clearContext();
  }

  private static UsernamePasswordAuthenticationToken signInWith(String... roles) {
    var authentication = new UsernamePasswordAuthenticationToken(UUID.randomUUID(), null,
        Arrays.stream(roles).map(role -> new SimpleGrantedAuthority("ROLE_" + role)).toList());
    SecurityContextHolder.getContext().setAuthentication(authentication);
    return authentication;
  }

  private static FeaturePermission row(String feature, String role, boolean allowed) {
    FeaturePermission permission = new FeaturePermission();
    permission.setFeatureKey(feature);
    permission.setRole(role);
    permission.setAllowed(allowed);
    return permission;
  }

  @ParameterizedTest
  @ValueSource(strings = {"RADIOLOGIST", "RADIOLOGY_HOD", "TECHNICIAN", "CLINICIAN"})
  void aNonAdministratorReadsOnlyTheEntriesOfTheirOwnRole(String role) throws Exception {
    when(repo.findByRoleIn(List.of(role))).thenReturn(List.of(row("worklist", role, true)));

    mvc.perform(get("/api/v1/me/feature-permissions").principal(signInWith(role)))
        .andExpect(status().isOk())
        .andExpect(content().json("""
            [{"featureKey":"worklist","role":"%s","allowed":true}]""".formatted(role)));

    verify(repo).findByRoleIn(List.of(role));
    verify(repo, Mockito.never()).findAll();
  }

  @Test
  void someoneWithTwoRolesGetsBoth() throws Exception {
    var authentication = signInWith("RADIOLOGIST", "RADIOLOGY_HOD");

    mvc.perform(get("/api/v1/me/feature-permissions").principal(authentication)).andExpect(status().isOk());

    verify(repo).findByRoleIn(List.of("RADIOLOGIST", "RADIOLOGY_HOD"));
  }

  @Test
  void anAccountWithoutRolesGetsNothingAndAsksTheDatabaseNothing() throws Exception {
    mvc.perform(get("/api/v1/me/feature-permissions").principal(signInWith()))
        .andExpect(status().isOk())
        .andExpect(content().json("[]"));

    verifyNoInteractions(repo);
  }

  @ParameterizedTest
  @ValueSource(strings = {"RADIOLOGIST", "RADIOLOGY_HOD", "TECHNICIAN", "CLINICIAN"})
  void theWholeMatrixAndSavingItStayAdministratorOnly(String role) throws Exception {
    signInWith(role);

    mvc.perform(get("/api/v1/admin/feature-permissions")).andExpect(status().isForbidden());
    mvc.perform(put("/api/v1/admin/feature-permissions").contentType(MediaType.APPLICATION_JSON)
            .content("""
                [{"featureKey":"audit_log","role":"%s","allowed":true}]""".formatted(role)))
        .andExpect(status().isForbidden());

    verifyNoInteractions(repo);
  }

  @Test
  void anAdministratorReadsTheWholeMatrix() throws Exception {
    signInWith("ADMIN");
    when(repo.findAll()).thenReturn(List.of(row("worklist", "TECHNICIAN", false), row("worklist", "ADMIN", true)));

    mvc.perform(get("/api/v1/admin/feature-permissions"))
        .andExpect(status().isOk())
        .andExpect(content().json("""
            [{"featureKey":"worklist","role":"TECHNICIAN","allowed":false},
             {"featureKey":"worklist","role":"ADMIN","allowed":true}]"""));

    verify(repo, Mockito.never()).save(any());
  }
}
