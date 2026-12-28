package mnh.mri.mwl;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Arrays;
import java.util.Objects;
import org.junit.jupiter.api.Test;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;

/** Exams reach the scanners from HIS / FHIR orders only: the worklist API offers no way to book one. */
class NoManualBookingTest {

  @Test
  void nothingCreatesAnEntryOnTheWorklistItself() {
    var creating = Arrays.stream(ScannerWorklistController.class.getDeclaredMethods())
        .map(m -> AnnotatedElementUtils.findMergedAnnotation(m, RequestMapping.class))
        .filter(Objects::nonNull)
        .filter(mapping -> Arrays.asList(mapping.method()).contains(RequestMethod.POST))
        // a POST on the collection itself; /{id}/cancel, /{id}/reinstate and /sync act on what exists
        .filter(mapping -> mapping.path().length == 0);

    assertThat(creating).isEmpty();
  }
}
