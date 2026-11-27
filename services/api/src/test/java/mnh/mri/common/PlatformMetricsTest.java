package mnh.mri.common;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class PlatformMetricsTest {

  @Test
  void readsOrthancSizesSentAsStrings() {
    // Orthanc /statistics: "TotalDiskSize" : "1273607943"
    assertThat(PlatformMetrics.num("1273607943")).isEqualTo(1_273_607_943d);
  }

  @Test
  void readsOrthancCountsSentAsNumbers() {
    assertThat(PlatformMetrics.num(2400)).isEqualTo(2400d);
  }

  @Test
  void unreadableValuesCountAsZero() {
    assertThat(PlatformMetrics.num("n/a")).isZero();
    assertThat(PlatformMetrics.num(null)).isZero();
  }
}
