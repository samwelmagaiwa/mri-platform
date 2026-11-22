package mnh.mri.burn;

import static mnh.mri.burn.BurnStatus.CANCELLED;
import static mnh.mri.burn.BurnStatus.DONE;
import static mnh.mri.burn.BurnStatus.FAILED;
import static mnh.mri.burn.BurnStatus.PREPARING;
import static mnh.mri.burn.BurnStatus.QUEUED;
import static mnh.mri.burn.BurnStatus.VERIFYING;
import static mnh.mri.burn.BurnStatus.WAITING_FOR_DISC;
import static mnh.mri.burn.BurnStatus.WRITING;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.EnumSet;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

class BurnStatusTest {

  @Test
  void happyPathGoesThroughEveryStageInOrder() {
    assertThat(QUEUED.canTransitionTo(PREPARING)).isTrue();
    assertThat(PREPARING.canTransitionTo(WRITING)).isTrue();
    assertThat(WRITING.canTransitionTo(VERIFYING)).isTrue();
    assertThat(VERIFYING.canTransitionTo(DONE)).isTrue();
  }

  @Test
  void noStageCanBeSkipped() {
    assertThat(QUEUED.canTransitionTo(WRITING)).isFalse();
    assertThat(PREPARING.canTransitionTo(VERIFYING)).isFalse();
    assertThat(WRITING.canTransitionTo(DONE)).as("an unverified disc is never DONE").isFalse();
    assertThat(VERIFYING.canTransitionTo(WRITING)).isFalse();
  }

  @ParameterizedTest
  @EnumSource(value = BurnStatus.class, names = {"QUEUED", "PREPARING", "WAITING_FOR_DISC", "WRITING", "VERIFYING"})
  void everyActiveStageCanFailOrBeCancelled(BurnStatus status) {
    assertThat(status.isActive()).isTrue();
    assertThat(status.canTransitionTo(FAILED)).isTrue();
    assertThat(status.canTransitionTo(CANCELLED)).isTrue();
  }

  @ParameterizedTest
  @EnumSource(value = BurnStatus.class, names = {"DONE", "FAILED", "CANCELLED"})
  void terminalStatusesAreFinal(BurnStatus status) {
    assertThat(status.isActive()).isFalse();
    for (BurnStatus next : BurnStatus.values()) {
      assertThat(status.canTransitionTo(next)).isFalse();
    }
  }

  @Test
  void activeSetMatchesTheDatabaseIndex() {
    assertThat(BurnStatus.ACTIVE).isEqualTo(EnumSet.of(QUEUED, PREPARING, WAITING_FOR_DISC, WRITING, VERIFYING));
  }

  @Test
  void waitingForADiscSitsBetweenPreparingAndWriting() {
    assertThat(PREPARING.canTransitionTo(WAITING_FOR_DISC)).isTrue();
    assertThat(WAITING_FOR_DISC.canTransitionTo(WRITING)).isTrue();
    assertThat(WAITING_FOR_DISC.canTransitionTo(VERIFYING)).isFalse();
    assertThat(WRITING.canTransitionTo(WAITING_FOR_DISC)).as("never back once writing").isFalse();
  }

  @Test
  void simulatedLabelsNeverClaimADiscWasWritten() {
    for (BurnStatus s : BurnStatus.values()) {
      assertThat(s.label(true)).doesNotContain("burned").doesNotContain("Writing disc");
    }
    assertThat(DONE.label(true)).isEqualTo("Simulation finished — no disc was written");
    assertThat(DONE.label(false)).isEqualTo("Disc burned and verified");
  }

  @Test
  void requireTransitionRejectsIllegalMoves() {
    assertThatThrownBy(() -> DONE.requireTransitionTo(WRITING))
        .isInstanceOf(IllegalStateException.class).hasMessageContaining("DONE");
  }
}
