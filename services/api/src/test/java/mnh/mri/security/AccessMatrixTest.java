package mnh.mri.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import mnh.mri.dicom.token.DicomWebTokenService;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.authorization.AuthorizationResult;
import org.springframework.security.authorization.method.PreAuthorizeAuthorizationManager;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.util.SimpleMethodInvocation;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;

/**
 * The web and desktop apps decide what to show each role from {@code access-matrix.json}; the API decides what each
 * role may do with {@code @PreAuthorize}. This holds the two together: every endpoint is listed here with the
 * capability it belongs to, and Spring Security's own evaluator must allow exactly the roles the table names. A new
 * endpoint, or a rule changed on one side only, fails the build.
 */
class AccessMatrixTest {

  private static final Path MATRIX =
      Path.of("..", "..", "viewer", "src", "app", "core", "auth", "access-matrix.json");

  /** Any signed-in account with an application role. */
  private static final String SIGNED_IN = "(signed in)";

  /** No login: permitted in {@link SecurityConfig}, which checks a link token or an agent key where one applies. */
  private static final String PUBLIC = "(public)";

  /**
   * Capabilities no controller method stands for: the statistics page is built from endpoints listed under other
   * capabilities, and storing DICOM goes through the proxy, where StowPolicy checks it (tested below).
   */
  private static final Set<String> WITHOUT_ENDPOINT = Set.of("statistics_dashboard", "dicom_annotate");

  private static final Map<String, String> ENDPOINTS = new LinkedHashMap<>();

  private static Map<String, Set<String>> matrix;

  private static void area(String capability, String... endpoints) {
    for (String endpoint : endpoints) {
      assertThat(ENDPOINTS.put(endpoint, capability)).as("listed twice: %s", endpoint).isNull();
    }
  }

  @BeforeAll
  static void load() throws IOException {
    matrix = new ObjectMapper().readValue(MATRIX.toFile(), new TypeReference<LinkedHashMap<String, Set<String>>>() {});

    area(PUBLIC,
        "POST /api/v1/auth/login", "POST /api/v1/auth/refresh", "GET /api/v1/health",
        "GET /api/v1/public/reports/{reportId}/verification",
        "GET /api/v1/public/critical-results/acknowledge", "POST /api/v1/public/critical-results/acknowledge",
        "GET /api/v1/downloads/{ticket}", "POST /api/v1/webhook/orthanc",
        "POST /api/v1/burn-agent/{drive}/poll", "POST /api/v1/burn-agent/{drive}/jobs/{jobId}/report",
        "GET /api/v1/burn-agent/{drive}/jobs/{jobId}/disc.zip");

    area(SIGNED_IN,
        "POST /api/v1/auth/logout", "POST /api/v1/auth/change-password",
        "GET /api/v1/me/notification-preferences", "PUT /api/v1/me/notification-preferences",
        "GET /api/v1/ai-models", "GET /api/v1/model-versions/approved", "GET /api/v1/departments",
        "GET /api/v1/studies/{studyId}/assignments/active",
        "GET /api/v1/research-exports/mine", "POST /api/v1/research-exports/{id}/download-ticket",
        // Reads here; storing DICOM through it is checked separately (StowPolicy, below).
        "GET /api/v1/dicomweb/**", "POST /api/v1/dicomweb/**", "OPTIONS /api/v1/dicomweb/**");

    area("worklist",
        "GET /api/v1/studies", "GET /api/v1/worklist/external", "GET /api/v1/worklist/modality-counts",
        "GET /api/v1/worklist/events");
    area("study_viewer",
        "GET /api/v1/studies/{id}", "GET /api/v1/studies/{studyId}/report",
        "GET /api/v1/studies/{studyId}/report/pdf", "GET /api/v1/studies/{studyId}/critical-results",
        "POST /api/v1/share-links/resolve");
    area("study_triage",
        "PATCH /api/v1/studies/{id}/priority", "GET /api/v1/studies/{studyId}/corrections");
    area("study_export",
        "POST /api/v1/studies/{studyId}/download-ticket",
        "GET /api/v1/studies/{studyId}/send", "POST /api/v1/studies/{studyId}/send",
        "GET /api/v1/studies/{studyId}/share-links", "POST /api/v1/studies/{studyId}/share-links",
        "DELETE /api/v1/studies/{studyId}/share-links/{linkId}",
        "GET /api/v1/dicom-nodes/destinations");
    area("disc_burn",
        "GET /api/v1/studies/{studyId}/burn/plan", "POST /api/v1/studies/{studyId}/burn",
        "GET /api/v1/burn-jobs/{jobId}", "POST /api/v1/burn-jobs/{jobId}/recheck",
        "POST /api/v1/burn-jobs/{jobId}/cancel");
    area("remote_retrieve",
        "GET /api/v1/dicom-nodes/sources", "POST /api/v1/dicom-nodes/{name}/query",
        "POST /api/v1/dicom-nodes/{name}/retrieve", "GET /api/v1/dicom-nodes/jobs/{jobId}");

    area("report_editor",
        "PUT /api/v1/studies/{studyId}/report", "POST /api/v1/studies/{studyId}/report/sign",
        "POST /api/v1/studies/{studyId}/report/addenda");
    area("report_templates",
        "GET /api/v1/report-templates", "GET /api/v1/report-phrases", "POST /api/v1/report-phrases",
        "PUT /api/v1/report-phrases/{id}", "DELETE /api/v1/report-phrases/{id}");
    area("report_template_management",
        "POST /api/v1/report-templates", "PUT /api/v1/report-templates/{id}",
        "DELETE /api/v1/report-templates/{id}");
    area("critical_results",
        "POST /api/v1/studies/{studyId}/critical-results", "GET /api/v1/critical-results",
        "GET /api/v1/critical-results/summary", "GET /api/v1/critical-results/{id}",
        "POST /api/v1/critical-results/{id}/verbal-acknowledgement", "POST /api/v1/critical-results/{id}/cancel");
    area("peer_review",
        "GET /api/v1/peer-reviews/my", "GET /api/v1/peer-reviews/by-report/{reportId}",
        "POST /api/v1/peer-reviews/reports/{reportId}", "PATCH /api/v1/peer-reviews/{reviewId}/complete");
    area("peer_review_oversight", "GET /api/v1/peer-reviews/pending");

    area("scanner_worklist", "GET /api/v1/scanner-worklist", "GET /api/v1/scanner-worklist/health");
    area("scanner_booking",
        "POST /api/v1/scanner-worklist", "POST /api/v1/scanner-worklist/{id}/cancel",
        "POST /api/v1/scanner-worklist/{id}/reinstate", "POST /api/v1/scanner-worklist/sync");
    area("intake",
        "POST /api/v1/studies/{studyId}/assignments", "DELETE /api/v1/studies/{studyId}/assignments/active");
    area("fhir_orders", "GET /api/v1/fhir-orders", "GET /api/v1/fhir-orders/pending");
    area("fhir_order_management", "POST /api/v1/fhir-orders", "PATCH /api/v1/fhir-orders/{orderId}/match");
    area("upload_studies",
        "POST /api/v1/upload", "POST /api/v1/upload/batch", "POST /api/v1/studies",
        "POST /api/v1/studies/scan-started");
    area("study_correction",
        "POST /api/v1/studies/{studyId}/corrections/patient", "POST /api/v1/studies/{studyId}/corrections/merge",
        "POST /api/v1/studies/{studyId}/corrections/split");
    area("pacs_connection", "GET /api/v1/pacs-connection");
    area("clinician_portal", "GET /api/v1/clinician/patients");

    area("ai_findings",
        "GET /api/v1/studies/{studyId}/analysis/latest", "GET /api/v1/studies/{studyId}/analysis/{jobId}/regions");
    area("ai_review",
        "POST /api/v1/studies/{studyId}/analysis", "GET /api/v1/studies/{studyId}/analysis/models",
        "PATCH /api/v1/regions/{regionId}/review");
    area("ai_models", "GET /api/v1/model-versions");
    area("ai_model_management",
        "POST /api/v1/model-versions", "PATCH /api/v1/model-versions/{id}/status", "PATCH /api/v1/ai-models/{id}");
    area("ai_analytics", "GET /api/v1/analysis-jobs/analytics");
    area("research_export", "POST /api/v1/research-exports");
    area("research_export_review",
        "GET /api/v1/research-exports", "GET /api/v1/research-exports/pending",
        "PATCH /api/v1/research-exports/{id}/review", "POST /api/v1/research-exports/{id}/retry");
    area("slicer_access",
        "GET /api/v1/dicomweb-tokens", "POST /api/v1/dicomweb-tokens",
        "POST /api/v1/dicomweb-tokens/slicer-launch", "DELETE /api/v1/dicomweb-tokens/{id}");

    area("departments", "POST /api/v1/departments", "DELETE /api/v1/departments/{id}");
    area("audit_log", "GET /api/v1/admin/audit", "GET /api/v1/admin/audit/export");
    area("platform_monitoring", "GET /api/v1/internal/monitoring-access");
    area("user_management",
        "GET /api/v1/admin/users", "GET /api/v1/admin/users/{id}", "POST /api/v1/admin/users",
        "PATCH /api/v1/admin/users/{id}", "GET /api/v1/admin/pacs/search", "POST /api/v1/admin/pacs/sync",
        "POST /api/v1/admin/pacs/sync/selected", "GET /api/v1/admin/clinician-access",
        "POST /api/v1/admin/clinician-access", "DELETE /api/v1/admin/clinician-access/{id}");
    area("study_delete",
        "POST /api/v1/studies/{id}/soft-delete", "POST /api/v1/studies/{id}/restore",
        "DELETE /api/v1/studies/{id}");
    area("dicom_nodes",
        "GET /api/v1/dicom-nodes", "GET /api/v1/dicom-nodes/{name}", "POST /api/v1/dicom-nodes",
        "PUT /api/v1/dicom-nodes/{name}", "DELETE /api/v1/dicom-nodes/{name}",
        "POST /api/v1/dicom-nodes/{name}/echo", "GET /api/v1/dicom-nodes/type-defaults",
        "PUT /api/v1/pacs-connection");
    area("system_settings", "GET /api/v1/admin/settings", "PUT /api/v1/admin/settings");
  }

  /** A controller method and the "VERB /path" it answers. */
  private record Endpoint(String name, Class<?> controller, Method method) {}

  private static List<Endpoint> endpoints() throws ClassNotFoundException {
    var scanner = new ClassPathScanningCandidateComponentProvider(false);
    scanner.addIncludeFilter(new AnnotationTypeFilter(RestController.class));
    // The burn-station endpoints exist only when discs are burnt by an agent; they belong in the list all the same.
    scanner.setEnvironment(new MockEnvironment().withProperty("burner.mode", "agent"));
    List<Endpoint> found = new ArrayList<>();
    for (BeanDefinition def : scanner.findCandidateComponents("mnh.mri")) {
      Class<?> controller = Class.forName(def.getBeanClassName());
      if (controller.getEnclosingClass() != null) {
        continue; // a test's stand-in controller
      }
      RequestMapping base = AnnotatedElementUtils.findMergedAnnotation(controller, RequestMapping.class);
      String prefix = base == null || base.path().length == 0 ? "" : base.path()[0];
      for (Method method : controller.getDeclaredMethods()) {
        RequestMapping mapping = AnnotatedElementUtils.findMergedAnnotation(method, RequestMapping.class);
        if (mapping == null) {
          continue;
        }
        String[] paths = mapping.path().length == 0 ? new String[] {""} : mapping.path();
        for (String path : paths) {
          for (RequestMethod verb : mapping.method()) {
            found.add(new Endpoint(verb + " " + prefix + path, controller, method));
          }
        }
      }
    }
    return found;
  }

  /** The application roles the endpoint's own rule lets through. An endpoint without one is open to all of them. */
  private static Set<String> allowedByTheApi(Endpoint endpoint) {
    var manager = new PreAuthorizeAuthorizationManager();
    var invocation = new SimpleMethodInvocation(
        mock(endpoint.controller()), endpoint.method(), new Object[endpoint.method().getParameterCount()]);
    Set<String> allowed = new LinkedHashSet<>();
    for (String role : SecurityConfig.APPLICATION_ROLES) {
      Authentication caller = UsernamePasswordAuthenticationToken.authenticated(
          "someone", null, List.of(new SimpleGrantedAuthority("ROLE_" + role)));
      AuthorizationResult result = manager.authorize(() -> caller, invocation);
      if (result == null || result.isGranted()) {
        allowed.add(role);
      }
    }
    return allowed;
  }

  @Test
  void everyEndpointIsListedAndNothingListedIsGone() throws Exception {
    Set<String> served = new TreeSet<>();
    endpoints().forEach(e -> served.add(e.name()));
    assertThat(served).containsExactlyInAnyOrderElementsOf(ENDPOINTS.keySet());
  }

  @Test
  void everyCapabilityIsUsedAndKnown() {
    Set<String> used = new TreeSet<>(ENDPOINTS.values());
    used.remove(PUBLIC);
    used.remove(SIGNED_IN);
    used.addAll(WITHOUT_ENDPOINT);
    assertThat(used).containsExactlyInAnyOrderElementsOf(matrix.keySet());
  }

  @Test
  void theApiAllowsExactlyTheRolesTheTableNames() throws Exception {
    Set<String> everyRole = Set.of(SecurityConfig.APPLICATION_ROLES);
    List<String> disagreements = new ArrayList<>();
    for (Endpoint endpoint : endpoints()) {
      String capability = ENDPOINTS.get(endpoint.name());
      if (capability == null) {
        continue; // reported by everyEndpointIsListedAndNothingListedIsGone
      }
      if (PUBLIC.equals(capability)) {
        if (AnnotatedElementUtils.hasAnnotation(endpoint.method(), PreAuthorize.class)
            || AnnotatedElementUtils.hasAnnotation(endpoint.controller(), PreAuthorize.class)) {
          disagreements.add(endpoint.name() + " is listed as public but has a role rule");
        }
        continue;
      }
      Set<String> expected = SIGNED_IN.equals(capability) ? everyRole : matrix.get(capability);
      Set<String> actual = allowedByTheApi(endpoint);
      if (!actual.equals(expected)) {
        disagreements.add(endpoint.name() + " [" + capability + "] API " + actual + ", table " + expected);
      }
    }
    assertThat(disagreements).isEmpty();
  }

  @Test
  void theTableNamesOnlyApplicationRolesAndNeverShutsOutTheAdministrator() {
    matrix.forEach((capability, roles) -> assertThat(roles)
        .as(capability)
        .contains("ADMIN")
        .isSubsetOf(Arrays.asList(SecurityConfig.APPLICATION_ROLES)));
  }

  @Test
  void theHeadOfRadiologyDoesAllRadiologistWorkAndNoTechnicianOrAdministrationWork() {
    matrix.forEach((capability, roles) -> {
      if (roles.contains("RADIOLOGIST")) {
        assertThat(roles).as(capability).contains("RADIOLOGY_HOD");
      }
    });
    for (String capability : List.of("scanner_booking", "intake", "fhir_order_management", "upload_studies",
        "study_correction", "pacs_connection", "clinician_portal", "report_template_management",
        "ai_model_management", "research_export_review", "user_management", "study_delete", "dicom_nodes",
        "system_settings")) {
      assertThat(matrix.get(capability)).as(capability).doesNotContain("RADIOLOGY_HOD");
    }
  }

  @Test
  void theRulesKeptOutsideTheControllersMatchTheTableToo() throws Exception {
    assertThat(staticRoles(Class.forName("mnh.mri.dicom.StowPolicy"), "WRITE_ROLES"))
        .containsExactlyInAnyOrderElementsOf(matrix.get("dicom_annotate").stream().map(r -> "ROLE_" + r).toList());
    assertThat(staticRoles(DicomWebTokenService.class, "ALLOWED_ROLES"))
        .containsExactlyInAnyOrderElementsOf(matrix.get("slicer_access"));
  }

  private static Set<String> staticRoles(Class<?> type, String name) throws ReflectiveOperationException {
    Field field = type.getDeclaredField(name);
    field.setAccessible(true);
    Set<String> roles = new LinkedHashSet<>();
    ((Set<?>) field.get(null)).forEach(r -> roles.add((String) r));
    return roles;
  }
}
