package mnh.mri.analysis;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.Filter;
import java.util.List;
import java.util.UUID;
import mnh.mri.analysis.repository.AnalysisJobRepository;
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
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockServletContext;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

/**
 * Who may read the AI analytics, through the real security chain and the controller's own rule. The web app's route and
 * menu are held to the same roles in {@code ai-analytics.access.spec.ts}.
 */
class AnalyticsAccessTest {

  private static final String PATH = "/api/v1/analysis-jobs/analytics";

  private static final JwtTokenProvider JWT =
      new JwtTokenProvider("test-only-signing-secret-of-32-characters-or-more", 30, 8);

  private static final AnalysisJobRepository REPO = mock(AnalysisJobRepository.class);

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
      return new JwtAuthEntryPoint(new ObjectMapper());
    }

    @Bean DicomWebTokenFilter dicomWebTokenFilter(JwtAuthEntryPoint entryPoint) {
      return new DicomWebTokenFilter(mock(DicomWebTokenService.class), entryPoint);
    }

    @Bean RateLimitFilter rateLimitFilter() {
      return new RateLimitFilter();
    }

    @Bean AnalyticsController analyticsController() {
      return new AnalyticsController(REPO);
    }

    @Bean GlobalExceptionHandler globalExceptionHandler() {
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
  void noJobsYet() {
    reset(REPO);
    when(REPO.analyticsPerModel()).thenReturn(List.of());
  }

  private static MockHttpServletRequestBuilder analyticsAs(String... roles) {
    return get(PATH).header(HttpHeaders.AUTHORIZATION,
        "Bearer " + JWT.generateAccessToken(UUID.randomUUID(), "someone", List.of(roles), false));
  }

  @ParameterizedTest
  @ValueSource(strings = {"ADMIN", "RADIOLOGY_HOD"})
  void adminsAndTheRadiologyHodMayReadTheAnalytics(String role) throws Exception {
    mvc.perform(analyticsAs(role)).andExpect(status().isOk()).andExpect(jsonPath("$.overallTotal").value(0));
  }

  @Test
  void aRadiologistWhoIsAlsoHodMayReadThem() throws Exception {
    mvc.perform(analyticsAs("RADIOLOGIST", "RADIOLOGY_HOD")).andExpect(status().isOk());
  }

  @ParameterizedTest
  @ValueSource(strings = {"RADIOLOGIST", "TECHNICIAN", "CLINICIAN", "ML_ENGINEER"})
  void everyOtherRoleIsRefusedBeforeAnyDataIsRead(String role) throws Exception {
    mvc.perform(analyticsAs(role)).andExpect(status().isForbidden());
    verify(REPO, never()).analyticsPerModel();
  }

  @Test
  void anAccountWithNoRoleIsRefused() throws Exception {
    mvc.perform(analyticsAs()).andExpect(status().isForbidden());
    verify(REPO, never()).analyticsPerModel();
  }

  @Test
  void anonymousCallersAreNotSignedIn() throws Exception {
    mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
    verify(REPO, never()).analyticsPerModel();
  }
}
