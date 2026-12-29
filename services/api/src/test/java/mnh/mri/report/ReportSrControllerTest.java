package mnh.mri.report;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.servlet.Filter;
import java.util.List;
import java.util.UUID;
import mnh.mri.common.GlobalExceptionHandler;
import mnh.mri.dicom.token.DicomWebTokenService;
import mnh.mri.security.DicomWebTokenFilter;
import mnh.mri.security.JwtAuthEntryPoint;
import mnh.mri.security.JwtAuthFilter;
import mnh.mri.security.JwtTokenProvider;
import mnh.mri.security.RateLimitFilter;
import mnh.mri.security.SecurityConfig;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockServletContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import tools.jackson.databind.json.JsonMapper;

/** Only an administrator may run the backfill, checked on the real security filter chain and method security. */
class ReportSrControllerTest {

  private static final JwtTokenProvider JWT =
      new JwtTokenProvider("test-only-signing-secret-of-32-characters-or-more", 30, 8);

  private static final ReportSrService SERVICE = mock(ReportSrService.class);

  private static AnnotationConfigWebApplicationContext context;
  private static MockMvc mvc;

  @Configuration
  @EnableWebMvc
  static class Wiring {
    @Bean JwtTokenProvider jwtTokenProvider() {
      return JWT;
    }

    @Bean JwtAuthFilter jwtAuthFilter(JwtTokenProvider jwt) {
      return new JwtAuthFilter(jwt);
    }

    @Bean JwtAuthEntryPoint entryPoint() {
      return new JwtAuthEntryPoint(new JsonMapper());
    }

    @Bean DicomWebTokenFilter dicomWebTokenFilter(JwtAuthEntryPoint entryPoint) {
      return new DicomWebTokenFilter(mock(DicomWebTokenService.class), entryPoint);
    }

    @Bean RateLimitFilter rateLimitFilter() {
      return new RateLimitFilter();
    }

    @Bean ReportSrController reportSrController() {
      return new ReportSrController(SERVICE);
    }

    @Bean GlobalExceptionHandler exceptionHandler() {
      return new GlobalExceptionHandler();
    }
  }

  @BeforeAll
  static void start() {
    context = new AnnotationConfigWebApplicationContext();
    context.setServletContext(new MockServletContext());
    context.register(Wiring.class, SecurityConfig.class);
    context.refresh();
    mvc = MockMvcBuilders.webAppContextSetup(context)
        .addFilters(context.getBean("springSecurityFilterChain", Filter.class))
        .build();
  }

  @AfterAll
  static void stop() {
    context.close();
  }

  @BeforeEach
  void forgetCalls() {
    reset(SERVICE);
  }

  private static MockHttpServletRequestBuilder backfill(UUID user, String role) {
    return post("/api/v1/admin/report-copies/backfill").header(
        HttpHeaders.AUTHORIZATION, "Bearer " + JWT.generateAccessToken(user, "someone", List.of(role), false));
  }

  @Test
  void anonymousCallersAreNotSignedIn() throws Exception {
    mvc.perform(post("/api/v1/admin/report-copies/backfill")).andExpect(status().isUnauthorized());

    verifyNoInteractions(SERVICE);
  }

  @Test
  void noOtherRoleMayRunIt() throws Exception {
    for (String role : List.of("RADIOLOGIST", "RADIOLOGY_HOD", "TECHNICIAN", "CLINICIAN")) {
      mvc.perform(backfill(UUID.randomUUID(), role)).andExpect(status().isForbidden());
    }

    verifyNoInteractions(SERVICE);
  }

  @Test
  void anAdministratorGetsTheOutcomeAndIsTheOneAudited() throws Exception {
    UUID admin = UUID.randomUUID();
    UUID report = UUID.randomUUID();
    when(SERVICE.backfill(eq(admin), any(), any())).thenReturn(new ReportSrService.Backfill(
        2, 1, List.of(new ReportSrService.Failure(report, "The study has no images in the PACS"))));

    mvc.perform(backfill(admin, "ADMIN"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.stored").value(2))
        .andExpect(jsonPath("$.alreadyInPacs").value(1))
        .andExpect(jsonPath("$.failed[0].reportId").value(report.toString()))
        .andExpect(jsonPath("$.failed[0].reason").value("The study has no images in the PACS"));

    verify(SERVICE).backfill(eq(admin), any(), any());
  }
}
