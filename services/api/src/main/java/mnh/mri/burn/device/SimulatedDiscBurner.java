package mnh.mri.burn.device;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.DigestInputStream;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.function.DoubleConsumer;
import java.util.stream.Stream;

/**
 * Stand-in for a real drive in development and tests: "writes" by copying the disc tree
 * into {@code <root>/<drive>/} at a configurable speed, and "verifies" by reading that
 * copy back and comparing SHA-256 digests with the source. Jobs it runs are marked
 * simulated everywhere; it never claims a physical disc was written.
 *
 * <p>{@code failStage} ({@code write} or {@code verify}) makes that stage fail half-way,
 * to exercise the failure path end to end.
 */
public class SimulatedDiscBurner implements DiscBurner {

  private static final int CHUNK = 256 * 1024;

  private final Path root;
  private final long writeBytesPerSecond;
  private final long readBytesPerSecond;
  private final String failStage;

  /** Speeds of 0 or less mean "as fast as the disk allows" (tests). */
  public SimulatedDiscBurner(Path root, long writeBytesPerSecond, long readBytesPerSecond, String failStage) {
    this.root = root;
    this.writeBytesPerSecond = writeBytesPerSecond;
    this.readBytesPerSecond = readBytesPerSecond;
    this.failStage = failStage == null ? "" : failStage.trim().toLowerCase(Locale.ROOT);
  }

  @Override
  public String name() {
    return "simulated";
  }

  @Override
  public boolean simulated() {
    return true;
  }

  /** Where the simulated disc for {@code drive} ends up (inspect it to check the layout). */
  public Path discDir(String drive) {
    return root.resolve(drive.replaceAll("[^A-Za-z0-9._-]", "_"));
  }

  @Override
  public void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
    Path disc = discDir(spec.drive());
    try {
      FileTrees.deleteRecursively(disc);   // a fresh blank disc
      Files.createDirectories(disc);
      Meter meter = new Meter(spec.contentBytes(), writeBytesPerSecond, progress, token, failsAt("write"));
      for (Path file : files(spec.sourceDir())) {
        Path target = disc.resolve(spec.sourceDir().relativize(file).toString());
        Files.createDirectories(target.getParent());
        try (InputStream in = Files.newInputStream(file); OutputStream out = Files.newOutputStream(target)) {
          byte[] buf = new byte[CHUNK];
          int n;
          while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            meter.advance(n);
          }
        }
      }
      progress.accept(1);
    } catch (IOException e) {
      throw new BurnException("Simulated write failed: " + e.getMessage(), e);
    }
  }

  @Override
  public void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
    Path disc = discDir(spec.drive());
    try {
      Meter meter = new Meter(spec.contentBytes(), readBytesPerSecond, progress, token, failsAt("verify"));
      List<Path> sourceFiles = files(spec.sourceDir());
      if (!Files.isDirectory(disc) || sourceFiles.size() != files(disc).size()) {
        throw new BurnException("Verification failed: the disc does not hold the files that were written. "
            + "Do not give this disc to the patient; burn a new one.");
      }
      for (Path file : sourceFiles) {
        Path onDisc = disc.resolve(spec.sourceDir().relativize(file).toString());
        if (!Files.isRegularFile(onDisc)
            || !Arrays.equals(sha256(file, null), sha256(onDisc, meter))) {
          throw new BurnException("Verification failed: the data read back from the disc does not match. "
              + "Do not give this disc to the patient; burn a new one.");
        }
      }
      progress.accept(1);
    } catch (IOException e) {
      throw new BurnException("Simulated verification failed: " + e.getMessage(), e);
    }
  }

  private boolean failsAt(String stage) {
    return stage.equals(failStage);
  }

  private static List<Path> files(Path dir) throws IOException {
    try (Stream<Path> walk = Files.walk(dir)) {
      return walk.filter(Files::isRegularFile).sorted().toList();
    }
  }

  private static byte[] sha256(Path file, Meter meter) throws IOException {
    MessageDigest digest;
    try {
      digest = MessageDigest.getInstance("SHA-256");
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
    try (InputStream in = new DigestInputStream(Files.newInputStream(file), digest)) {
      byte[] buf = new byte[CHUNK];
      int n;
      while ((n = in.read(buf)) > 0) {
        if (meter != null) {
          meter.advance(n);
        }
      }
    }
    return digest.digest();
  }

  /** Reports progress, throttles to the simulated drive speed and injects failures. */
  private static final class Meter {
    private final long total;
    private final long bytesPerSecond;
    private final DoubleConsumer progress;
    private final CancellationToken token;
    private final boolean failHalfway;
    private final long startNanos = System.nanoTime();
    private long done;

    Meter(long total, long bytesPerSecond, DoubleConsumer progress, CancellationToken token, boolean failHalfway) {
      this.total = Math.max(1, total);
      this.bytesPerSecond = bytesPerSecond;
      this.progress = progress;
      this.token = token;
      this.failHalfway = failHalfway;
    }

    void advance(long bytes) {
      token.throwIfCancelled();
      done += bytes;
      double fraction = (double) done / total;
      if (failHalfway && fraction >= 0.5) {
        throw new BurnException("Simulated drive error (burner.simulated.fail-stage). "
            + "On a real drive: insert a new blank disc and try again.");
      }
      progress.accept(fraction);
      throttle();
    }

    private void throttle() {
      if (bytesPerSecond <= 0) {
        return;
      }
      long dueNanos = (long) (done * 1e9 / bytesPerSecond);
      long aheadMs = (dueNanos - (System.nanoTime() - startNanos)) / 1_000_000;
      while (aheadMs > 0) {
        token.throwIfCancelled();
        long nap = Math.min(aheadMs, 200);
        try {
          Thread.sleep(nap);
        } catch (InterruptedException e) {
          Thread.currentThread().interrupt();
          throw new BurnException("The burn was interrupted (server shutting down).", e);
        }
        aheadMs -= nap;
      }
    }
  }
}
