package mnh.mri.study;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;
import mnh.mri.study.correction.StudyCorrectionController;
import org.junit.jupiter.api.Test;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;

/**
 * Guards the rule that only an administrator may delete, hide or restore a study.
 *
 * <p>Authorization on this API is declared per endpoint with {@code @PreAuthorize}, and any endpoint without one is open
 * to every signed-in user (see SecurityConfig: {@code anyRequest().authenticated()}). A new "delete"-style endpoint added
 * to the study controller without the annotation would therefore silently let doctors or technicians remove exams; this
 * test fails the build instead.
 */
class StudyDeletionAccessTest {

  private static final String ADMIN_ONLY = "hasRole('ADMIN')";
  private static final Pattern DESTRUCTIVE_PATH = Pattern.compile(".*(delete|remove|purge|restore|trash|erase).*", Pattern.CASE_INSENSITIVE);

  @Test
  void softDelete_restore_andPermanentDelete_areAdminOnly() {
    for (String name : List.of("softDelete", "restore", "deleteStudy")) {
      Method m = studyControllerMethod(name);
      assertThat(adminOnly(m)).as("StudyController.%s must be restricted to hasRole('ADMIN')", name).isTrue();
    }
  }

  @Test
  void everyDestructiveStudyEndpoint_isAdminOnly() {
    List<String> open = new ArrayList<>();
    for (Method m : StudyController.class.getDeclaredMethods()) {
      if (isDestructive(m) && !adminOnly(m)) {
        open.add(m.getName());
      }
    }
    assertThat(open)
        .as("Study endpoints that delete, hide or restore must carry @PreAuthorize(\"" + ADMIN_ONLY + "\")")
        .isEmpty();
  }

  @Test
  void studyCorrections_areLimitedToAdminAndTechnician() {
    // Merge retires the merged-away record (its images move into the target study); correct and split rewrite studies.
    // None of them is a plain delete, but they change the worklist, so doctors must not reach them.
    for (String name : List.of("correctPatient", "merge", "split")) {
      Method m = Arrays.stream(StudyCorrectionController.class.getDeclaredMethods())
          .filter(x -> x.getName().equals(name)).findFirst().orElseThrow();
      PreAuthorize pa = m.getAnnotation(PreAuthorize.class);
      assertThat(pa).as("StudyCorrectionController.%s needs @PreAuthorize", name).isNotNull();
      assertThat(pa.value()).isEqualTo("hasAnyRole('ADMIN', 'TECHNICIAN')");
    }
  }

  private static Method studyControllerMethod(String name) {
    return Arrays.stream(StudyController.class.getDeclaredMethods())
        .filter(m -> m.getName().equals(name)).findFirst()
        .orElseThrow(() -> new AssertionError("StudyController." + name + " no longer exists: update this guard test"));
  }

  private static boolean adminOnly(Method m) {
    PreAuthorize pa = m.getAnnotation(PreAuthorize.class);
    return pa != null && ADMIN_ONLY.equals(pa.value());
  }

  /** An HTTP DELETE, or a mapping whose path says delete / remove / purge / restore. */
  private static boolean isDestructive(Method m) {
    RequestMapping rm = AnnotatedElementUtils.findMergedAnnotation(m, RequestMapping.class);
    if (rm == null) {
      return false;
    }
    boolean httpDelete = Arrays.asList(rm.method()).contains(RequestMethod.DELETE);
    boolean pathSaysSo = Arrays.stream(rm.path()).anyMatch(p -> DESTRUCTIVE_PATH.matcher(p).matches());
    return httpDelete || pathSaysSo;
  }
}
