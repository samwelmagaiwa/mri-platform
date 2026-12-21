package mnh.mri.report.template;

import static org.assertj.core.api.Assertions.assertThat;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;

/** Access control, Swagger documentation and bean-validation rules of the template / phrase API. */
class TemplateApiContractTest {

  private static final Validator VALIDATOR = Validation.buildDefaultValidatorFactory().getValidator();

  private static boolean isHandler(Method m) {
    return m.isAnnotationPresent(GetMapping.class) || m.isAnnotationPresent(PostMapping.class)
        || m.isAnnotationPresent(PutMapping.class) || m.isAnnotationPresent(DeleteMapping.class);
  }

  private static String rolesOf(Class<?> controller, Method m) {
    PreAuthorize p = m.getAnnotation(PreAuthorize.class);
    if (p == null) p = controller.getAnnotation(PreAuthorize.class);
    return p == null ? null : p.value();
  }

  @Test
  void everyHandlerIsDocumentedAndRestrictedToTheRadiologyRoles() {
    for (Class<?> c : List.of(ReportTemplateController.class, ReportPhraseController.class)) {
      assertThat(c.isAnnotationPresent(Tag.class)).as("%s @Tag", c.getSimpleName()).isTrue();
      int handlers = 0;
      for (Method m : c.getDeclaredMethods()) {
        if (!isHandler(m)) continue;
        handlers++;
        String where = c.getSimpleName() + "." + m.getName();
        assertThat(m.isAnnotationPresent(Operation.class)).as(where + " @Operation").isTrue();
        assertThat(m.isAnnotationPresent(ApiResponse.class) || m.isAnnotationPresent(ApiResponses.class))
            .as(where + " @ApiResponse").isTrue();
        String roles = rolesOf(c, m);
        assertThat(roles).as(where + " @PreAuthorize").isNotNull();
        // never reachable by technicians, clinicians or ML engineers
        assertThat(roles).doesNotContain("TECHNICIAN", "CLINICIAN", "ML_ENGINEER", "permitAll");
        assertThat(roles).contains("ADMIN");
      }
      assertThat(handlers).isGreaterThan(0);
    }
  }

  @Test
  void templateWritesRemainAdminOnlyAndReadsIncludeRadiologists() throws Exception {
    Class<ReportTemplateController> c = ReportTemplateController.class;
    for (Method m : c.getDeclaredMethods()) {
      if (!isHandler(m)) continue;
      String roles = rolesOf(c, m);
      if (m.isAnnotationPresent(GetMapping.class)) {
        assertThat(roles).contains("RADIOLOGIST");
      } else {
        assertThat(roles).isEqualTo("hasRole('ADMIN')");
      }
    }
  }

  @Test
  void sectionBeanValidationRejectsBadKeysAndOversizedText() {
    Set<?> ok = VALIDATOR.validate(new TemplateSection("f_chest", "FINDINGS - CHEST", SectionKind.FINDINGS, "text"));
    assertThat(ok).isEmpty();
    assertThat(VALIDATOR.validate(new TemplateSection("Bad Key!", "T", SectionKind.FINDINGS, "x"))).isNotEmpty();
    assertThat(VALIDATOR.validate(new TemplateSection("k", "", SectionKind.FINDINGS, "x"))).isNotEmpty();
    assertThat(VALIDATOR.validate(new TemplateSection("k", "T", null, "x"))).isNotEmpty();
    assertThat(VALIDATOR.validate(new TemplateSection("k", "T", SectionKind.FINDINGS,
        "x".repeat(TemplateSection.MAX_TEXT + 1)))).isNotEmpty();
  }

  @Test
  void saveRequestValidatesNestedSectionsAndTheirCount() {
    var bad = new ReportTemplateSaveRequest("n", "CT", null,
        List.of(new TemplateSection("BAD", "T", SectionKind.FINDINGS, "x")));
    assertThat(VALIDATOR.validate(bad)).isNotEmpty();
    var many = new ReportTemplateSaveRequest("n", "CT", null,
        java.util.stream.IntStream.range(0, ReportTemplateService.MAX_SECTIONS + 1)
            .mapToObj(i -> new TemplateSection("s" + i, "T", SectionKind.FINDINGS, "x")).toList());
    assertThat(VALIDATOR.validate(many)).isNotEmpty();
    assertThat(VALIDATOR.validate(new ReportTemplateSaveRequest(" ", "CT", "b", null))).isNotEmpty();
  }

  @Test
  void phraseShortcutsAreRestrictedToASafeAlphabet() {
    assertThat(VALIDATOR.validate(new ReportPhraseSaveRequest("no-fx_1", "t", null, null))).isEmpty();
    for (String bad : new String[] {"A", "x", "has space", "<script>", "UPPER", "a".repeat(31)}) {
      assertThat(VALIDATOR.validate(new ReportPhraseSaveRequest(bad, "t", null, null))).as(bad).isNotEmpty();
    }
    assertThat(VALIDATOR.validate(new ReportPhraseSaveRequest("ok", "x".repeat(2001), null, null))).isNotEmpty();
  }
}
