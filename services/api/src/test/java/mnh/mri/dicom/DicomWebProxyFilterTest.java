package mnh.mri.dicom;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.junit.jupiter.api.Test;

class DicomWebProxyFilterTest {

  private static String series(String uid) {
    return "{\"0020000E\":{\"vr\":\"UI\",\"Value\":[\"" + uid + "\"]}}";
  }

  @Test
  void seriesListKeepsOnlyAllowedSeries() {
    byte[] qido = ("[" + series("1.1") + "," + series("1.2") + "," + series("1.3") + "]")
        .getBytes(StandardCharsets.UTF_8);

    String out = new String(DicomWebProxyController.keepSeries(qido, Set.of("1.1", "1.3")), StandardCharsets.UTF_8);

    assertThat(out).contains("\"1.1\"").contains("\"1.3\"").doesNotContain("\"1.2\"");
  }

  @Test
  void unparsableListLeaksNothing() {
    byte[] garbage = "not json".getBytes(StandardCharsets.UTF_8);
    assertThat(new String(DicomWebProxyController.keepSeries(garbage, Set.of("1.1")), StandardCharsets.UTF_8))
        .isEqualTo("[]");
  }
}
