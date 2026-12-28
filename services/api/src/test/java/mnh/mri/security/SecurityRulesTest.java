package mnh.mri.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.Filter;
import jakarta.servlet.http.Cookie;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import mnh.mri.dicom.token.DicomWebTokenService;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.http.HttpHeaders;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

/** The rules every request passes through, exercised on the real security filter chain. */
class SecurityRulesTest {

  private static final JwtTokenProvider JWT =
      new JwtTokenProvider("test-only-signing-secret-of-32-characters-or-more", 30, 8);

  private static AnnotationConfigWebApplicationContext context;
  private static MockMvc mvc;

  /** Stands in for the real controllers: these paths carry no @PreAuthorize of their own. */
  @RestController
  static class Probe {
    @GetMapping({"/api/v1/studies", "/api/v1/dicomweb/studies", "/api/v1/health"})
    String read() {
      return "ok";
    }

    @PostMapping({"/api/v1/auth/login", "/api/v1/auth/refresh", "/api/v1/auth/logout",
        "/api/v1/auth/change-password", "/api/v1/studies"})
    String write() {
      return "ok";
    }
  }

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

    @Bean Probe probe() {
      return new Probe();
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

  private static String token(boolean mustChangePassword, String... roles) {
    return JWT.generateAccessToken(UUID.randomUUID(), "someone", List.of(roles), mustChangePassword);
  }

  private static MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder request, String token) {
    return request.header(HttpHeaders.AUTHORIZATION, "Bearer " + token);
  }

  @Test
  void anonymousCallersAreNotSignedIn() throws Exception {
    mvc.perform(get("/api/v1/studies")).andExpect(status().isUnauthorized());
  }

  @Test
  void aTrailingSlashDoesNotInheritAnOpenRule() throws Exception {
    // The open rules are exact paths, so a variant of one needs sign-in like any other path (GHSA-qrf8-rpgm-gx6r).
    for (MockHttpServletRequestBuilder variant : List.of(
        get("/api/v1/health/"), get("/api/v1/prometheus/"), post("/api/v1/auth/login/"),
        post("/api/v1/auth/refresh/"), post("/api/v1/webhook/orthanc/"), get("/api/v1/downloads/ticket/"),
        get("/api/v1/public/critical-results/acknowledge/"))) {
      mvc.perform(variant).andExpect(status().isUnauthorized());
    }
  }

  @Test
  void everyApplicationRoleMayUseTheApi() throws Exception {
    for (String role : SecurityConfig.APPLICATION_ROLES) {
      mvc.perform(as(get("/api/v1/studies"), token(false, role))).andExpect(status().isOk());
    }
  }

  @Test
  void anAccountWithNoApplicationRoleGetsNoData() throws Exception {
    for (String token : List.of(token(false), token(false, "ML_ENGINEER"))) {
      mvc.perform(as(get("/api/v1/studies"), token)).andExpect(status().isForbidden());
      mvc.perform(as(get("/api/v1/dicomweb/studies"), token)).andExpect(status().isForbidden());
      mvc.perform(as(post("/api/v1/auth/change-password"), token)).andExpect(status().isOk());
      mvc.perform(as(post("/api/v1/auth/logout"), token)).andExpect(status().isOk());
    }
  }

  @Test
  void untilThePasswordIsChangedOnlyTheSignInCallsWork() throws Exception {
    String pending = token(true, "ADMIN");
    for (MockHttpServletRequestBuilder blocked : List.of(
        get("/api/v1/studies"), post("/api/v1/studies"), get("/api/v1/dicomweb/studies"), get("/api/v1/health"))) {
      mvc.perform(as(blocked, pending))
          .andExpect(status().isForbidden())
          .andExpect(jsonPath("$.code").value("PASSWORD_CHANGE_REQUIRED"));
    }
    for (String path : List.of("/api/v1/auth/login", "/api/v1/auth/refresh", "/api/v1/auth/logout",
        "/api/v1/auth/change-password")) {
      mvc.perform(as(post(path), pending)).andExpect(status().isOk());
    }
  }

  @Test
  void theViewerCookieIsHeldToTheSameRule() throws Exception {
    mvc.perform(get("/api/v1/dicomweb/studies").cookie(new Cookie("mri_viewer_token", token(true, "ADMIN"))))
        .andExpect(status().isForbidden());
  }

  @Test
  void everyRoleAnEndpointAsksForIsAnApplicationRole() throws Exception {
    // Otherwise the base rule would lock that role out of the endpoint meant for it.
    var scanner = new ClassPathScanningCandidateComponentProvider(false);
    scanner.addIncludeFilter(new AnnotationTypeFilter(RestController.class));
    List<String> named = new ArrayList<>();
    for (BeanDefinition def : scanner.findCandidateComponents("mnh.mri")) {
      Class<?> controller = Class.forName(def.getBeanClassName());
      List<PreAuthorize> rules = new ArrayList<>();
      rules.add(controller.getAnnotation(PreAuthorize.class));
      for (var method : controller.getDeclaredMethods()) {
        rules.add(method.getAnnotation(PreAuthorize.class));
      }
      for (PreAuthorize rule : rules) {
        if (rule != null && rule.value().startsWith("has")) {
          Matcher quoted = Pattern.compile("'([A-Z_]+)'").matcher(rule.value());
          while (quoted.find()) {
            named.add(quoted.group(1));
          }
        }
      }
    }
    assertThat(named).isNotEmpty().isSubsetOf(Arrays.asList(SecurityConfig.APPLICATION_ROLES));
  }
}
