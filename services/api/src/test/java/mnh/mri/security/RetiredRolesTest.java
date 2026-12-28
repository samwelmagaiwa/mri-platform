package mnh.mri.security;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import mnh.mri.dicom.token.DicomWebTokenService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.RestController;

/**
 * A retired role must not come back through a forgotten annotation. ML_ENGINEER was removed (migration V40): its duties
 * belong to ADMIN. An endpoint that still named it would be reachable by nobody it was meant for, or worse, by a new role
 * that someone later creates with the same name.
 */
class RetiredRolesTest {

  private static final List<String> RETIRED = List.of("ML_ENGINEER");

  @Test
  void noEndpointNamesARetiredRole() throws Exception {
    var scanner = new ClassPathScanningCandidateComponentProvider(false);
    scanner.addIncludeFilter(new AnnotationTypeFilter(RestController.class));
    List<String> offenders = new ArrayList<>();
    int controllers = 0;
    for (BeanDefinition def : scanner.findCandidateComponents("mnh.mri")) {
      controllers++;
      Class<?> c = Class.forName(def.getBeanClassName());
      collect(c.getSimpleName(), c.getAnnotation(PreAuthorize.class), offenders);
      for (Method m : c.getDeclaredMethods()) {
        collect(c.getSimpleName() + "." + m.getName(), m.getAnnotation(PreAuthorize.class), offenders);
      }
    }
    assertThat(controllers).as("controllers scanned").isGreaterThan(20);
    assertThat(offenders).isEmpty();
  }

  @Test
  void the3dSlicerTokenIsForTheRolesThatReadImages() throws Exception {
    Field f = DicomWebTokenService.class.getDeclaredField("ALLOWED_ROLES");
    f.setAccessible(true);
    assertThat((Set<?>) f.get(null)).isEqualTo(Set.of("ADMIN", "RADIOLOGIST", "RADIOLOGY_HOD"));
  }

  private static void collect(String where, PreAuthorize rule, List<String> offenders) {
    if (rule == null) {
      return;
    }
    for (String role : RETIRED) {
      if (rule.value().contains(role)) {
        offenders.add(where + " -> " + rule.value());
      }
    }
  }
}
