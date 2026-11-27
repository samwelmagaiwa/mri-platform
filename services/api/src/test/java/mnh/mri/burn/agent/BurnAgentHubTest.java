package mnh.mri.burn.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import mnh.mri.burn.DiscMedia;
import mnh.mri.burn.agent.BurnAgentHub.Instruction;
import mnh.mri.burn.agent.BurnAgentHub.Phase;
import mnh.mri.burn.device.BurnSpec;
import org.junit.jupiter.api.Test;

class BurnAgentHubTest {

  /** A clock the test moves by hand. */
  static final class TestClock extends Clock {
    Instant now = Instant.parse("2026-11-22T08:00:00Z");

    @Override public ZoneOffset getZone() { return ZoneOffset.UTC; }
    @Override public Clock withZone(java.time.ZoneId zone) { return this; }
    @Override public Instant instant() { return now; }

    void advance(Duration d) { now = now.plus(d); }
  }

  private final TestClock clock = new TestClock();
  private final BurnAgentHub hub = new BurnAgentHub(clock, Duration.ofSeconds(20));

  private BurnSpec spec(UUID jobId) {
    return new BurnSpec(jobId, "PC1", Path.of("/tmp/x"), "MNH_X", DiscMedia.DVD, 1_300_000_000L, 1_290_000_000L);
  }

  @Test
  void stationIsOfflineUntilItPollsAndAgainWhenItStops() {
    assertThat(hub.availability("PC1").ready()).isFalse();
    assertThat(hub.availability("PC1").detail()).contains("offline");

    hub.poll("PC1", "HL-DT-ST DVDRAM GP65", false);
    assertThat(hub.availability("PC1").ready()).isTrue();
    assertThat(hub.availability("PC1").detail()).contains("GP65");

    clock.advance(Duration.ofSeconds(21));
    assertThat(hub.availability("PC1").ready()).isFalse();
  }

  @Test
  void stationWithoutARecorderCannotBurn() {
    hub.poll("PC1", null, false);
    assertThat(hub.availability("PC1").ready()).isFalse();
    assertThat(hub.availability("PC1").detail()).contains("no CD/DVD drive");
  }

  @Test
  void testDriveIsReportedAsSuch() {
    hub.poll("PC1", "Test drive", true);
    assertThat(hub.testDrive("PC1")).isTrue();
    assertThat(hub.availability("PC1").detail()).contains("no disc is written");
  }

  @Test
  void offeredTaskIsHandedToTheStationAndProgressRecorded() {
    UUID job = UUID.randomUUID();
    hub.offer(spec(job), List.of());

    assertThat(hub.poll("PC1", "rec", false)).hasValueSatisfying(t -> assertThat(t.spec().jobId()).isEqualTo(job));
    Instruction i = hub.report("PC1", job, Phase.WRITING, 1.7, null, null);

    assertThat(i.cancel()).isFalse();
    assertThat(hub.currentTask("PC1").phase()).isEqualTo(Phase.WRITING);
    assertThat(hub.currentTask("PC1").fraction()).as("clamped").isEqualTo(1.0);
  }

  @Test
  void reportsForUnknownJobsAreToldToStop() {
    assertThat(hub.report("PC1", UUID.randomUUID(), Phase.WRITING, 0.1, null, null).cancel()).isTrue();
  }

  @Test
  void releasingARunningTaskCancelsItAtTheStation() {
    UUID job = UUID.randomUUID();
    hub.offer(spec(job), List.of());
    hub.report("PC1", job, Phase.WRITING, 0.2, null, null);

    hub.release("PC1");

    assertThat(hub.report("PC1", job, Phase.WRITING, 0.3, null, null).cancel()).isTrue();
    assertThat(hub.discSource("PC1", job)).as("no more downloads").isEmpty();
    hub.report("PC1", job, Phase.CANCELLED, 0, null, null);
    assertThat(hub.currentTask("PC1")).as("gone once the station stopped").isNull();
  }

  @Test
  void releasingAnUntakenOfferRemovesIt() {
    UUID job = UUID.randomUUID();
    hub.offer(spec(job), List.of());
    hub.release("PC1");
    assertThat(hub.poll("PC1", "rec", false)).isEmpty();
  }

  @Test
  void terminalPhaseIsNotOverwritten() {
    UUID job = UUID.randomUUID();
    hub.offer(spec(job), List.of());
    hub.report("PC1", job, Phase.DONE, 1, null, null);
    hub.report("PC1", job, Phase.WRITING, 0.1, null, null);
    assertThat(hub.currentTask("PC1").phase()).isEqualTo(Phase.DONE);
  }

  @Test
  void recheckIsDeliveredOnce() {
    UUID job = UUID.randomUUID();
    hub.offer(spec(job), List.of());
    hub.recheck("PC1");
    assertThat(hub.report("PC1", job, Phase.NEED_DISC, 0, null, null).recheck()).isTrue();
    assertThat(hub.report("PC1", job, Phase.NEED_DISC, 0, null, null).recheck()).isFalse();
  }

  @Test
  void oneTaskPerStation() {
    hub.offer(spec(UUID.randomUUID()), List.of());
    assertThatThrownBy(() -> hub.offer(spec(UUID.randomUUID()), List.of()))
        .isInstanceOf(IllegalStateException.class);
  }
}
