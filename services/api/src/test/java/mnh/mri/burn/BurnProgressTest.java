package mnh.mri.burn;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

class BurnProgressTest {

  @Test
  void stagesMapOntoConsecutiveRanges() {
    assertThat(BurnProgress.overall(BurnStatus.QUEUED, 0.7)).isZero();
    assertThat(BurnProgress.overall(BurnStatus.PREPARING, 0)).isZero();
    assertThat(BurnProgress.overall(BurnStatus.PREPARING, 1)).isEqualTo(25);
    assertThat(BurnProgress.overall(BurnStatus.WAITING_FOR_DISC, 0.9)).isEqualTo(25);
    assertThat(BurnProgress.overall(BurnStatus.WRITING, 0)).isEqualTo(25);
    assertThat(BurnProgress.overall(BurnStatus.WRITING, 0.5)).isEqualTo(50);
    assertThat(BurnProgress.overall(BurnStatus.WRITING, 1)).isEqualTo(75);
    assertThat(BurnProgress.overall(BurnStatus.VERIFYING, 0)).isEqualTo(75);
    assertThat(BurnProgress.overall(BurnStatus.VERIFYING, 1)).isEqualTo(99);
    assertThat(BurnProgress.overall(BurnStatus.DONE, 0)).isEqualTo(100);
  }

  @Test
  void hundredPercentOnlyWhenDone() {
    for (BurnStatus s : List.of(BurnStatus.PREPARING, BurnStatus.WRITING, BurnStatus.VERIFYING)) {
      assertThat(BurnProgress.overall(s, 1.0)).isLessThan(100);
    }
  }

  @Test
  void roundsDownSoAStageNeverLooksFinishedEarly() {
    assertThat(BurnProgress.overall(BurnStatus.WRITING, 0.999)).isEqualTo(74);
  }

  @Test
  void clampsOutOfRangeAndNaNFractions() {
    assertThat(BurnProgress.overall(BurnStatus.WRITING, -3)).isEqualTo(25);
    assertThat(BurnProgress.overall(BurnStatus.WRITING, 7)).isEqualTo(75);
    assertThat(BurnProgress.overall(BurnStatus.WRITING, Double.NaN)).isEqualTo(25);
  }

  @Test
  void isMonotonicAcrossTheWholeBurn() {
    int last = 0;
    for (BurnStatus s : List.of(BurnStatus.PREPARING, BurnStatus.WRITING, BurnStatus.VERIFYING)) {
      for (int i = 0; i <= 100; i++) {
        int p = BurnProgress.overall(s, i / 100.0);
        assertThat(p).isGreaterThanOrEqualTo(last);
        last = p;
      }
    }
  }

  @Test
  void failedAndCancelledHaveNoProgressOfTheirOwn() {
    assertThatThrownBy(() -> BurnProgress.overall(BurnStatus.FAILED, 0.5))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> BurnProgress.overall(BurnStatus.CANCELLED, 0.5))
        .isInstanceOf(IllegalArgumentException.class);
  }
}
