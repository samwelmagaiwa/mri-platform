package mnh.mri.burn.device;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import mnh.mri.burn.DiscMedia;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

class SimulatedDiscBurnerTest {

  @TempDir Path tmp;
  private Path source;
  private BurnSpec spec;

  @BeforeEach
  void setUp() throws IOException {
    source = Files.createDirectories(tmp.resolve("staging"));
    Files.write(source.resolve("DICOMDIR"), new byte[3000]);
    Files.createDirectories(source.resolve("IMAGES"));
    Files.write(source.resolve("IMAGES/IM0"), new byte[600_000]);
    spec = new BurnSpec(java.util.UUID.randomUUID(), "SIM-1", source, "MNH_T", DiscMedia.CD, 10_000_000L, 603_000L);
  }

  @Test
  void writesACopyAndVerifiesIt() {
    SimulatedDiscBurner burner = new SimulatedDiscBurner(tmp.resolve("drives"), 0, 0, "");
    List<Double> progress = new ArrayList<>();

    burner.write(spec, progress::add, new CancellationToken());
    burner.verify(spec, f -> { }, new CancellationToken());

    assertThat(burner.discDir("SIM-1").resolve("IMAGES/IM0")).hasSize(600_000);
    assertThat(progress).isSorted().last().isEqualTo(1.0);
  }

  @Test
  void verificationDetectsCorruptedDisc() throws IOException {
    SimulatedDiscBurner burner = new SimulatedDiscBurner(tmp.resolve("drives"), 0, 0, "");
    burner.write(spec, f -> { }, new CancellationToken());
    byte[] bad = new byte[600_000];
    bad[123] = 1;
    Files.write(burner.discDir("SIM-1").resolve("IMAGES/IM0"), bad);

    assertThatThrownBy(() -> burner.verify(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("does not match");
  }

  @Test
  void injectedFailureStopsHalfWay() {
    SimulatedDiscBurner burner = new SimulatedDiscBurner(tmp.resolve("drives"), 0, 0, "write");
    assertThatThrownBy(() -> burner.write(spec, f -> { }, new CancellationToken()))
        .isInstanceOf(BurnException.class).hasMessageContaining("Simulated drive error");
  }

  @Test
  void cancellationStopsTheWrite() {
    SimulatedDiscBurner burner = new SimulatedDiscBurner(tmp.resolve("drives"), 0, 0, "");
    CancellationToken token = new CancellationToken();
    token.cancel();
    assertThatThrownBy(() -> burner.write(spec, f -> { }, token)).isInstanceOf(BurnCancelledException.class);
  }
}
