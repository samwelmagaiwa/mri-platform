package mnh.mri.burn.agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import mnh.mri.burn.BurnerProperties;
import mnh.mri.burn.DiscMedia;
import mnh.mri.burn.agent.AgentDtos.AgentHello;
import mnh.mri.burn.agent.AgentDtos.AgentReport;
import mnh.mri.burn.agent.BurnAgentHub.Phase;
import mnh.mri.burn.device.BurnSpec;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class BurnAgentControllerTest {

  private static final String KEY = "0123456789abcdef0123456789abcdef";

  @TempDir Path tmp;
  private BurnAgentHub hub;
  private BurnAgentController controller;

  @BeforeEach
  void setUp() {
    hub = new BurnAgentHub(Clock.systemUTC(), Duration.ofSeconds(20));
    BurnerProperties props = new BurnerProperties(BurnerProperties.Mode.AGENT, List.of("PC1"), tmp, null, "xorriso",
        Duration.ofMinutes(1), Duration.ofMinutes(1),
        new BurnerProperties.Agent(KEY, Duration.ofSeconds(20), Duration.ofSeconds(90), Duration.ofMinutes(2)),
        new BurnerProperties.Simulated(0, 0, ""));
    controller = new BurnAgentController(hub, props);
  }

  private static HttpStatus statusOf(Throwable e) {
    return HttpStatus.valueOf(((ResponseStatusException) e).getStatusCode().value());
  }

  @Test
  void wrongOrMissingKeyIsRejected() {
    AgentHello hello = new AgentHello("1.0", "rec", false);
    assertThatThrownBy(() -> controller.poll("PC1", null, hello))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.UNAUTHORIZED));
    assertThatThrownBy(() -> controller.poll("PC1", KEY + "x", hello))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.UNAUTHORIZED));
    assertThat(hub.availability("PC1").ready()).as("a rejected poll does not count").isFalse();
  }

  @Test
  void unknownStationIsRejected() {
    assertThatThrownBy(() -> controller.poll("OTHER-PC", KEY, new AgentHello("1.0", "rec", false)))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.NOT_FOUND));
  }

  @Test
  void pollReturnsNothingThenTheOfferedDisc() {
    assertThat(controller.poll("PC1", KEY, new AgentHello("1.0", "rec", false)).getStatusCode().value())
        .isEqualTo(204);
    UUID job = UUID.randomUUID();
    hub.offer(new BurnSpec(job, "PC1", tmp, "MNH_X", DiscMedia.CD, 10_000_000, 5), List.of());

    var task = controller.poll("PC1", KEY, new AgentHello("1.0", "rec", false)).getBody();

    assertThat(task).isNotNull();
    assertThat(task.jobId()).isEqualTo(job);
    assertThat(task.mediaWord()).isEqualTo("CD");
    assertThat(task.downloadPath()).isEqualTo("/api/v1/burn-agent/PC1/jobs/" + job + "/disc.zip");
  }

  @Test
  void stationCannotReportOffered() {
    assertThatThrownBy(() -> controller.report("PC1", UUID.randomUUID(), KEY,
        new AgentReport(Phase.OFFERED, 0, null, null)))
        .satisfies(e -> assertThat(statusOf(e)).isEqualTo(HttpStatus.BAD_REQUEST));
  }

  @Test
  void zipHoldsTheWholeDiscTree() throws IOException {
    Files.createDirectories(tmp.resolve("IMAGES"));
    Files.writeString(tmp.resolve("IMAGES/IM0"), "image");
    Files.writeString(tmp.resolve("REPORT.PDF"), "%PDF");
    ByteArrayOutputStream out = new ByteArrayOutputStream();

    BurnAgentController.zip(tmp, out);

    List<String> names = new ArrayList<>();
    try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(out.toByteArray()))) {
      ZipEntry e;
      while ((e = zip.getNextEntry()) != null) {
        names.add(e.getName());
      }
    }
    assertThat(names).containsExactly("IMAGES/IM0", "REPORT.PDF");
  }
}
