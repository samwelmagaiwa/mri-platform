package mnh.mri.report.template;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

class TemplateRendererAndModalityTest {

  @Test
  void rendersTitleThenTextWithBlankLineBetweenSections() {
    String body = TemplateRenderer.render(List.of(
        new TemplateSection("technique", "TECHNIQUE", SectionKind.TECHNIQUE, "Axial CT."),
        new TemplateSection("impression", "IMPRESSION", SectionKind.IMPRESSION, "1. Normal.")));
    assertThat(body).isEqualTo("TECHNIQUE:\nAxial CT.\n\nIMPRESSION:\n1. Normal.");
  }

  @Test
  void aSectionWithoutTextKeepsItsHeading() {
    String body = TemplateRenderer.render(List.of(
        new TemplateSection("comparison", "COMPARISON", SectionKind.COMPARISON, "  ")));
    assertThat(body).isEqualTo("COMPARISON:");
  }

  @Test
  void modalitiesAreNormalisedAndRadiographyCodesMapToXr() {
    assertThat(TemplateModality.normalise("  ct ")).isEqualTo("CT");
    assertThat(TemplateModality.normalise("  ")).isNull();
    assertThat(TemplateModality.forExam("dx")).isEqualTo("XR");
    assertThat(TemplateModality.forExam("CR")).isEqualTo("XR");
    assertThat(TemplateModality.forExam("MR")).isEqualTo("MR");
    assertThat(TemplateModality.forExam(null)).isNull();
    assertThat(TemplateModality.isAllowed("XR")).isTrue();
    assertThat(TemplateModality.isAllowed(null)).isTrue();
    assertThat(TemplateModality.isAllowed("'; DROP TABLE")).isFalse();
  }
}
