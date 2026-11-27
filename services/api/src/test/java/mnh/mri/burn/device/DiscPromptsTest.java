package mnh.mri.burn.device;

import static org.assertj.core.api.Assertions.assertThat;

import mnh.mri.burn.DiscMedia;
import org.junit.jupiter.api.Test;

class DiscPromptsTest {

  private static final long NEED = 1_300_000_000L;

  @Test
  void noDiscAsksForTheRightMediaAndSize() {
    assertThat(DiscPrompts.problem(MediaState.empty(), DiscMedia.DVD, NEED))
        .contains("Insert a blank DVD — 1.3 GB needed");
    assertThat(DiscPrompts.problem(null, DiscMedia.CD, 120_000_000L))
        .contains("Insert a blank CD — 120 MB needed");
  }

  @Test
  void usedDiscIsNeverAccepted() {
    assertThat(DiscPrompts.problem(new MediaState(true, false, 0, "DVD+R"), DiscMedia.DVD, NEED))
        .hasValueSatisfying(p -> assertThat(p).startsWith("The disc in the drive is not blank"));
  }

  @Test
  void tooSmallDiscNamesWhatIsLoaded() {
    assertThat(DiscPrompts.problem(new MediaState(true, true, 737_000_000L, "CD-R"), DiscMedia.DVD, NEED))
        .hasValueSatisfying(p -> assertThat(p).contains("The CD-R in the drive holds only 737 MB")
            .endsWith("Insert a blank DVD — 1.3 GB needed"));
  }

  @Test
  void blankDiscWithRoomIsFine() {
    assertThat(DiscPrompts.problem(new MediaState(true, true, 4_700_000_000L, "DVD-R"), DiscMedia.DVD, NEED))
        .isEmpty();
  }
}
