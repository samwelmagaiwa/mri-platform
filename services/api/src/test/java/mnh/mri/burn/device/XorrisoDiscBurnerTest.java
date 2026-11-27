package mnh.mri.burn.device;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.function.Consumer;
import mnh.mri.burn.DiscMedia;
import org.junit.jupiter.api.Test;

class XorrisoDiscBurnerTest {

  private static final String BLANK_CD = """
      Drive current: -outdev '/dev/sr0'
      Media current: CD-R
      Media status : is blank
      Media space  : 359844s
      """;

  /** Replays scripted output and exit codes, and records the commands it was given. */
  private static final class ScriptedRunner implements CommandRunner {
    final List<List<String>> commands = new ArrayList<>();
    private final Deque<String> outputs = new ArrayDeque<>();
    private final Deque<Integer> exits = new ArrayDeque<>();

    ScriptedRunner then(String output, int exit) {
      outputs.add(output);
      exits.add(exit);
      return this;
    }

    @Override
    public int run(List<String> command, Consumer<String> lines, CancellationToken token) {
      commands.add(command);
      String output = outputs.isEmpty() ? "" : outputs.poll();
      output.lines().forEach(lines);
      return exits.isEmpty() ? 0 : exits.poll();
    }
  }

  private final BurnSpec spec = new BurnSpec(java.util.UUID.randomUUID(), "/dev/sr0", Path.of("/var/lib/mri/burn/jobs/x"), "MNH_ACC123",
      DiscMedia.CD, 300_000_000L, 290_000_000L);

  @Test
  void parsesBothPacifierStyles() {
    assertThat(XorrisoDiscBurner.parseWriteFraction(
        "xorriso : UPDATE : Writing:      32768s    9.6%   fifo 100%  buf  50%    4.1xC"))
        .hasValueCloseTo(0.096, org.assertj.core.data.Offset.offset(1e-9));
    assertThat(XorrisoDiscBurner.parseWriteFraction(" 12.50% done, estimate finish Sun Nov 22"))
        .hasValueCloseTo(0.125, org.assertj.core.data.Offset.offset(1e-9));
    assertThat(XorrisoDiscBurner.parseWriteFraction("xorriso : NOTE : Thank you for being patient")).isEmpty();
    assertThat(XorrisoDiscBurner.parseVerifiedBytes(
        "xorriso : UPDATE : 145000000 content bytes read in 9 seconds = 10.7xD")).hasValue(145_000_000L);
  }

  @Test
  void writesThenReportsProgressAndCompletes() {
    ScriptedRunner runner = new ScriptedRunner()
        .then(BLANK_CD, 0)
        .then("xorriso : UPDATE : Writing:  100000s   40.0%  fifo 100%\n"
            + "xorriso : UPDATE : Writing:  200000s   80.0%  fifo 100%\n", 0);
    List<Double> seen = new ArrayList<>();

    new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofMillis(300), java.time.Duration.ofMillis(10)).write(spec, seen::add, new CancellationToken());

    assertThat(seen).containsExactly(0.0, 0.4, 0.8, 1.0);
    List<String> write = runner.commands.get(1);
    assertThat(write).containsSequence("-outdev", "/dev/sr0")
        .containsSequence("-volid", "MNH_ACC123")
        .containsSequence("-md5", "on")
        .containsSequence("-close", "on")
        .doesNotContain("-blank");
    assertThat(write.get(write.size() - 1)).isEqualTo("-commit");
  }

  @Test
  void refusesWhenNoDiscIsLoaded() {
    ScriptedRunner runner = new ScriptedRunner().then("Media current: is not present\nMedia status : is not present\n", 0);
    assertThatThrownBy(() -> new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofMillis(300), java.time.Duration.ofMillis(10)).write(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("Insert a blank CD");
    assertThat(runner.commands).hasSize(1);   // never tried to write
  }

  @Test
  void refusesAUsedDiscInsteadOfBlankingIt() {
    ScriptedRunner runner = new ScriptedRunner()
        .then("Media status : is written , is closed\nMedia space  : 0s\n", 0);
    assertThatThrownBy(() -> new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofMillis(300), java.time.Duration.ofMillis(10)).write(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("not blank");
  }

  @Test
  void refusesWhenTheLoadedDiscIsTooSmall() {
    BurnSpec dvdSized = new BurnSpec(java.util.UUID.randomUUID(), "/dev/sr0", spec.sourceDir(), "MNH_X", DiscMedia.DVD, 1_500_000_000L, 1L);
    ScriptedRunner runner = new ScriptedRunner().then(BLANK_CD, 0);
    assertThatThrownBy(() -> new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofMillis(300), java.time.Duration.ofMillis(10)).write(dvdSized, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("holds only 737 MB");
  }

  @Test
  void nonZeroExitFailsTheWriteWithXorrisoReason() {
    ScriptedRunner runner = new ScriptedRunner()
        .then(BLANK_CD, 0)
        .then("libburn : FAILURE : Write error on medium\n", 32);
    assertThatThrownBy(() -> new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofMillis(300), java.time.Duration.ofMillis(10)).write(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class)
        .hasMessageContaining("Writing the disc failed")
        .hasMessageContaining("Write error on medium");
  }

  @Test
  void verificationPassesOnCleanReadBack() {
    ScriptedRunner runner = new ScriptedRunner()
        .then("xorriso : UPDATE : 145000000 content bytes read in 9 seconds\n", 0);
    List<Double> seen = new ArrayList<>();

    new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofMillis(300), java.time.Duration.ofMillis(10)).verify(spec, seen::add, new CancellationToken());

    assertThat(seen).containsExactly(0.0, 0.5, 1.0);
    assertThat(runner.commands.get(0)).containsSequence("-indev", "/dev/sr0").contains("-check_md5_r");
  }

  @Test
  void verificationFailsOnMd5Mismatch() {
    ScriptedRunner runner = new ScriptedRunner()
        .then("xorriso : SORRY : MD5 MISMATCH for data file '/IMAGES/IM0'\n", 32);
    assertThatThrownBy(() -> new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofMillis(300), java.time.Duration.ofMillis(10)).verify(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class)
        .hasMessageContaining("Verification failed")
        .hasMessageContaining("Do not give this disc");
  }

  @Test
  void waitsWithAPromptUntilABlankDiscIsInserted() {
    ScriptedRunner runner = new ScriptedRunner()
        .then("Media status : is not present", 0)
        .then("Media status : is not present", 0)
        .then(BLANK_CD, 0);
    List<String> prompts = new ArrayList<>();

    new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofSeconds(5), java.time.Duration.ofMillis(5))
        .awaitBlankDisc(spec, prompts::add, new CancellationToken());

    assertThat(prompts).as("same prompt shown once").containsExactly("Insert a blank CD — 300 MB needed");
    assertThat(runner.commands).hasSize(3);
  }

  @Test
  void waitingForADiscTimesOut() {
    ScriptedRunner runner = new ScriptedRunner();   // every probe: no disc
    assertThatThrownBy(() -> new XorrisoDiscBurner("xorriso", runner, java.time.Duration.ofMillis(30),
        java.time.Duration.ofMillis(5)).awaitBlankDisc(spec, p -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("No suitable blank disc");
  }

  @Test
  void waitingForADiscCanBeCancelled() {
    CancellationToken token = new CancellationToken();
    token.cancel();
    assertThatThrownBy(() -> new XorrisoDiscBurner("xorriso", new ScriptedRunner(), java.time.Duration.ofSeconds(5),
        java.time.Duration.ofMillis(5)).awaitBlankDisc(spec, p -> { }, token))
        .isInstanceOf(BurnCancelledException.class);
  }
}
