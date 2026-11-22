package mnh.mri.burn.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import mnh.mri.burn.BurnerProperties;
import mnh.mri.burn.DiscMedia;
import mnh.mri.burn.agent.BurnAgentHub.FileEntry;
import mnh.mri.burn.agent.BurnAgentHub.Phase;
import mnh.mri.burn.agent.BurnAgentHub.Task;
import mnh.mri.burn.device.BurnCancelledException;
import mnh.mri.burn.device.BurnException;
import mnh.mri.burn.device.BurnSpec;
import mnh.mri.burn.device.CancellationToken;
import mnh.mri.burn.device.MediaState;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Drives AgentDiscBurner against a scripted burn station running on its own thread. */
class AgentDiscBurnerTest {

  @TempDir Path tmp;
  private BurnAgentHub hub;
  private BurnSpec spec;
  private Thread station;
  private final List<String> prompts = new CopyOnWriteArrayList<>();
  private final List<Double> progress = new CopyOnWriteArrayList<>();

  @BeforeEach
  void setUp() throws IOException {
    hub = new BurnAgentHub(Clock.systemUTC(), Duration.ofSeconds(20));
    Path disc = Files.createDirectories(tmp.resolve("disc/IMAGES"));
    Files.write(disc.resolve("IM0"), new byte[5000]);
    Files.writeString(tmp.resolve("disc/README.TXT"), "hello");
    spec = new BurnSpec(UUID.randomUUID(), "PC1", tmp.resolve("disc"), "MNH_X", DiscMedia.DVD,
        1_300_000_000L, 5005);
  }

  @AfterEach
  void tearDown() throws InterruptedException {
    if (station != null) {
      station.interrupt();
      station.join(2000);
    }
  }

  private AgentDiscBurner burner(Duration pickup, Duration silence, Duration discWait) {
    BurnerProperties props = new BurnerProperties(BurnerProperties.Mode.AGENT, List.of("PC1"), tmp, null, "xorriso",
        Duration.ofMinutes(1), discWait, new BurnerProperties.Agent("k".repeat(32), Duration.ofSeconds(20), pickup,
        silence), new BurnerProperties.Simulated(0, 0, ""));
    return new AgentDiscBurner(hub, props, Duration.ofMillis(5));
  }

  private AgentDiscBurner burner() {
    return burner(Duration.ofSeconds(5), Duration.ofSeconds(5), Duration.ofSeconds(5));
  }

  /** Station behaviour: a list of (phase, fraction, media) reports sent ~every 20 ms after taking the task. */
  private record Step(Phase phase, double fraction, MediaState media, String message) {
    static Step of(Phase p, double f) { return new Step(p, f, null, null); }
  }

  private void startStation(List<Step> steps, AtomicBoolean cancelSeen) {
    hub.poll("PC1", "Test recorder", false);
    station = Thread.ofVirtual().start(() -> {
      try {
        Task task = null;
        while (task == null) {
          task = hub.poll("PC1", "Test recorder", false).orElse(null);
          Thread.sleep(5);
        }
        for (Step s : steps) {
          Thread.sleep(20);
          var instruction = hub.report("PC1", task.spec().jobId(), s.phase(), s.fraction(), s.message(), s.media());
          if (instruction.cancel()) {
            if (cancelSeen != null) cancelSeen.set(true);
            hub.report("PC1", task.spec().jobId(), Phase.CANCELLED, 0, null, null);
            return;
          }
        }
        while (true) {   // keep reporting the last step so the job never sees silence
          Thread.sleep(20);
          Step last = steps.get(steps.size() - 1);
          var instruction = hub.report("PC1", task.spec().jobId(), last.phase(), last.fraction(), last.message(),
              last.media());
          if (instruction.cancel()) {
            if (cancelSeen != null) cancelSeen.set(true);
            return;
          }
        }
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
      }
    });
  }

  @Test
  void fullBurnFollowsTheStationAndPromptsForTheDisc() {
    // Each waiting state is reported several times (~100 ms) so the job's poll cannot miss it.
    List<Step> steps = new java.util.ArrayList<>(List.of(Step.of(Phase.DOWNLOADING, 0.5)));
    steps.addAll(java.util.Collections.nCopies(5, new Step(Phase.NEED_DISC, 0, MediaState.empty(), null)));
    steps.addAll(java.util.Collections.nCopies(5,
        new Step(Phase.NEED_DISC, 0, new MediaState(true, true, 737_000_000L, "CD-R"), null)));
    steps.addAll(java.util.Collections.nCopies(5, Step.of(Phase.WRITING, 0.4)));
    steps.addAll(List.of(Step.of(Phase.WRITING, 0.9), Step.of(Phase.VERIFYING, 0.5), Step.of(Phase.DONE, 1)));
    startStation(steps, null);
    AgentDiscBurner b = burner();
    CancellationToken token = new CancellationToken();

    b.stage(spec, progress::add, token);
    b.awaitBlankDisc(spec, prompts::add, token);
    List<Double> writing = new CopyOnWriteArrayList<>();
    b.write(spec, writing::add, token);
    b.verify(spec, f -> { }, token);

    assertThat(progress).isSorted().last().isEqualTo(1.0);
    assertThat(prompts).containsExactly(
        "Insert a blank DVD — 1.3 GB needed",
        "The CD-R in the drive holds only 737 MB. Remove it. Insert a blank DVD — 1.3 GB needed");
    assertThat(writing).contains(0.4).last().isEqualTo(1.0);
  }

  @Test
  void manifestListsEveryFileWithItsHash() {
    List<FileEntry> files = AgentDiscBurner.manifest(spec.sourceDir(), 5005, f -> { }, new CancellationToken());
    assertThat(files).extracting(FileEntry::path).containsExactly("IMAGES/IM0", "README.TXT");
    assertThat(files.get(1).sha256())
        .isEqualTo("2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824");   // sha256("hello")
  }

  @Test
  void offlineStationIsRefusedBeforeAnythingIsOffered() {
    assertThatThrownBy(() -> burner().stage(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("offline");
    assertThat(hub.currentTask("PC1")).isNull();
  }

  @Test
  void stationFailureReasonIsShown() {
    startStation(List.of(Step.of(Phase.DOWNLOADING, 0.1), Step.of(Phase.WRITING, 0.2),
        new Step(Phase.FAILED, 0, null, "IMAPI2: the media is write protected.\r\n")), null);
    AgentDiscBurner b = burner();
    CancellationToken token = new CancellationToken();
    b.stage(spec, f -> { }, token);
    b.awaitBlankDisc(spec, prompts::add, token);

    assertThatThrownBy(() -> b.write(spec, f -> { }, token))
        .isInstanceOf(BurnException.class)
        .hasMessage("Burn station PC1: IMAPI2: the media is write protected.");
  }

  @Test
  void stationThatNeverTakesTheJobTimesOut() {
    hub.poll("PC1", "Test recorder", false);   // online, then silent
    assertThatThrownBy(() -> burner(Duration.ofMillis(50), Duration.ofSeconds(5), Duration.ofSeconds(5))
        .stage(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("did not take the job");
  }

  @Test
  void silentStationFailsTheJob() throws InterruptedException {
    hub.poll("PC1", "Test recorder", false);
    AgentDiscBurner b = burner(Duration.ofSeconds(5), Duration.ofMillis(80), Duration.ofSeconds(5));
    Thread offerTaker = Thread.ofVirtual().start(() -> {
      Task t = null;
      while (t == null) {
        t = hub.poll("PC1", "Test recorder", false).orElse(null);
      }
      hub.report("PC1", t.spec().jobId(), Phase.DOWNLOADING, 0.1, null, null);   // then nothing
    });
    assertThatThrownBy(() -> b.stage(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("Lost contact");
    offerTaker.join(1000);
  }

  @Test
  void cancellingWhileWaitingForADiscStopsTheStation() throws InterruptedException {
    AtomicBoolean cancelSeen = new AtomicBoolean();
    startStation(List.of(new Step(Phase.NEED_DISC, 0, MediaState.empty(), null)), cancelSeen);
    AgentDiscBurner b = burner();
    CancellationToken token = new CancellationToken();
    b.stage(spec, f -> { }, token);

    Thread.ofVirtual().start(() -> {
      try {
        Thread.sleep(60);
      } catch (InterruptedException ignored) {
        // test teardown
      }
      token.cancel();
    });
    assertThatThrownBy(() -> b.awaitBlankDisc(spec, prompts::add, token)).isInstanceOf(BurnCancelledException.class);
    station.join(2000);
    assertThat(cancelSeen).isTrue();
  }

  @Test
  void waitingForADiscTimesOutAndStopsTheStation() {
    startStation(List.of(new Step(Phase.NEED_DISC, 0, MediaState.empty(), null)), null);
    AgentDiscBurner b = burner(Duration.ofSeconds(5), Duration.ofSeconds(5), Duration.ofMillis(100));
    CancellationToken token = new CancellationToken();
    b.stage(spec, f -> { }, token);

    assertThatThrownBy(() -> b.awaitBlankDisc(spec, prompts::add, token))
        .isInstanceOf(BurnException.class).hasMessageContaining("No suitable blank disc");
    assertThat(hub.currentTask("PC1").cancelRequested()).isTrue();
  }
}
