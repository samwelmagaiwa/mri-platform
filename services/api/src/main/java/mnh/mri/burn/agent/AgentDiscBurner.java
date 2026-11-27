package mnh.mri.burn.agent;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HexFormat;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.DoubleConsumer;
import java.util.stream.Stream;
import mnh.mri.burn.BurnerProperties;
import mnh.mri.burn.agent.BurnAgentHub.FileEntry;
import mnh.mri.burn.agent.BurnAgentHub.Phase;
import mnh.mri.burn.agent.BurnAgentHub.Task;
import mnh.mri.burn.device.BurnCancelledException;
import mnh.mri.burn.device.BurnException;
import mnh.mri.burn.device.BurnSpec;
import mnh.mri.burn.device.CancellationToken;
import mnh.mri.burn.device.DiscBurner;
import mnh.mri.burn.device.DiscPrompts;

/**
 * Burns on a remote burn station: a Windows PC with the drive, running the burn agent
 * (scripts/burn-agent, IMAPI2). The API prepares the disc, then this burner offers it to
 * the station and follows what the station reports:
 *
 * <pre>
 * stage()          OFFERED → DOWNLOADING (station downloads disc.zip, checks SHA-256)
 * awaitBlankDisc() NEED_DISC while there is no suitable blank disc (prompt shown in the dialog)
 * write()          WRITING with IMAPI2 progress
 * verify()         VERIFYING: station reads every file back from the disc and compares SHA-256
 *                  DONE only after that check
 * </pre>
 * The station must report at least every few seconds; silence, a FAILED report or a
 * timeout fails the job with an operator-readable reason. Cancelling tells the station to stop.
 */
public class AgentDiscBurner implements DiscBurner {

  private static final int HASH_BUFFER = 256 * 1024;
  private static final int MESSAGE_MAX = 500;

  private final BurnAgentHub hub;
  private final Duration pickupTimeout;
  private final Duration silenceTimeout;
  private final Duration discWaitTimeout;
  private final Duration pollInterval;

  public AgentDiscBurner(BurnAgentHub hub, BurnerProperties props, Duration pollInterval) {
    this.hub = hub;
    this.pickupTimeout = props.agent().pickupTimeout();
    this.silenceTimeout = props.agent().silenceTimeout();
    this.discWaitTimeout = props.discWaitTimeout();
    this.pollInterval = pollInterval;
  }

  @Override
  public String name() {
    return "agent";
  }

  @Override
  public boolean simulated() {
    return false;
  }

  @Override
  public boolean simulatedOn(String drive) {
    return hub.testDrive(drive);
  }

  @Override
  public DriveAvailability availability(String drive) {
    return hub.availability(drive);
  }

  @Override
  public void stage(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
    DriveAvailability availability = hub.availability(spec.drive());
    if (!availability.ready()) {
      throw new BurnException(availability.detail());
    }
    List<FileEntry> files = manifest(spec.sourceDir(), spec.contentBytes(), f -> progress.accept(0.3 * f), token);
    Task task = hub.offer(spec, files);
    await(task, EnumSet.of(Phase.NEED_DISC, Phase.WRITING, Phase.VERIFYING, Phase.DONE), token, t -> {
      if (t.phase() == Phase.DOWNLOADING) {
        progress.accept(0.3 + 0.7 * t.fraction());
      }
    });
    progress.accept(1);
  }

  @Override
  public void awaitBlankDisc(BurnSpec spec, Consumer<String> prompt, CancellationToken token) {
    Task task = current(spec);
    Instant[] waitingSince = {null};
    String[] shown = {null};
    await(task, EnumSet.of(Phase.WRITING, Phase.VERIFYING, Phase.DONE), token, t -> {
      if (t.phase() != Phase.NEED_DISC) {
        return;
      }
      Instant now = hub.clock().instant();
      if (waitingSince[0] == null) {
        waitingSince[0] = now;
      }
      if (now.isAfter(waitingSince[0].plus(discWaitTimeout))) {
        t.requestCancel();
        throw new BurnException("No suitable blank disc was inserted within " + discWaitTimeout.toMinutes()
            + " minutes. Start the burn again when you have a blank "
            + DiscPrompts.mediaWord(spec.media()) + ".");
      }
      String text = DiscPrompts.problem(t.media(), spec.media(), spec.footprintBytes())
          .orElse("Insert a blank " + DiscPrompts.mediaWord(spec.media()) + " in burn station " + spec.drive());
      if (!text.equals(shown[0])) {
        shown[0] = text;
        prompt.accept(text);
      }
    });
  }

  @Override
  public void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
    Task task = current(spec);
    await(task, EnumSet.of(Phase.VERIFYING, Phase.DONE), token, t -> {
      if (t.phase() == Phase.WRITING) {
        progress.accept(t.fraction());
      }
    });
    progress.accept(1);
  }

  @Override
  public void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
    Task task = current(spec);
    await(task, EnumSet.of(Phase.DONE), token, t -> {
      if (t.phase() == Phase.VERIFYING) {
        progress.accept(t.fraction());
      }
    });
    progress.accept(1);
  }

  @Override
  public void recheck(String drive) {
    hub.recheck(drive);
  }

  @Override
  public void release(String drive) {
    hub.release(drive);
  }

  /**
   * Polls the task until it reaches one of {@code until}, calling {@code each} on the way.
   * Fails on a station FAILED/CANCELLED report, on silence and on a pickup timeout.
   */
  private void await(Task task, Set<Phase> until, CancellationToken token, Consumer<Task> each) {
    while (true) {
      if (token.isCancelled()) {
        task.requestCancel();
        throw new BurnCancelledException();
      }
      Phase phase = task.phase();
      if (phase == Phase.FAILED) {
        throw new BurnException("Burn station " + task.spec().drive() + ": " + stationMessage(task));
      }
      if (phase == Phase.CANCELLED) {
        throw new BurnException("The burn was stopped at burn station " + task.spec().drive()
            + (task.message() == null ? "." : ": " + stationMessage(task)));
      }
      if (until.contains(phase)) {
        return;
      }
      each.accept(task);
      checkContact(task);
      sleep();
    }
  }

  private void checkContact(Task task) {
    Instant now = hub.clock().instant();
    if (task.phase() == Phase.OFFERED) {
      if (now.isAfter(task.offeredAt().plus(pickupTimeout))) {
        task.requestCancel();
        throw new BurnException("Burn station " + task.spec().drive() + " did not take the job within "
            + pickupTimeout.toSeconds() + " seconds. Check that the burn agent is running on that PC.");
      }
    } else if (task.lastReport() != null && now.isAfter(task.lastReport().plus(silenceTimeout))) {
      task.requestCancel();
      throw new BurnException("Lost contact with burn station " + task.spec().drive() + " during the burn. "
          + "Check the disc there; if writing had started, discard it and burn again.");
    }
  }

  private Task current(BurnSpec spec) {
    Task t = hub.currentTask(spec.drive());
    if (t == null || !t.spec().jobId().equals(spec.jobId())) {
      throw new IllegalStateException("No burn station task for job " + spec.jobId());
    }
    return t;
  }

  private void sleep() {
    try {
      Thread.sleep(pollInterval.toMillis());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new BurnException("The burn was interrupted (server shutting down).", e);
    }
  }

  /** Station text is shown to users: no control characters, bounded length. */
  static String stationMessage(Task task) {
    String m = Objects.requireNonNullElse(task.message(), "the burn failed (no details reported).");
    m = m.replaceAll("\\p{Cntrl}", " ").trim();
    return m.length() > MESSAGE_MAX ? m.substring(0, MESSAGE_MAX) + "…" : m;
  }

  /** Path (with forward slashes), size and SHA-256 of every file in the disc tree. */
  static List<FileEntry> manifest(Path root, long totalBytes, DoubleConsumer progress, CancellationToken token) {
    List<Path> paths;
    try (Stream<Path> walk = Files.walk(root)) {
      paths = walk.filter(Files::isRegularFile).sorted().toList();
    } catch (IOException e) {
      throw new BurnException("Could not read the prepared disc: " + e.getMessage(), e);
    }
    List<FileEntry> entries = new ArrayList<>(paths.size());
    long done = 0;
    byte[] buf = new byte[HASH_BUFFER];
    for (Path p : paths) {
      try (InputStream in = Files.newInputStream(p)) {
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        int n;
        long size = 0;
        while ((n = in.read(buf)) > 0) {
          sha.update(buf, 0, n);
          size += n;
          done += n;
          token.throwIfCancelled();
        }
        entries.add(new FileEntry(root.relativize(p).toString().replace('\\', '/'), size,
            HexFormat.of().formatHex(sha.digest())));
        progress.accept(totalBytes <= 0 ? 1 : Math.min(1, (double) done / totalBytes));
      } catch (IOException e) {
        throw new BurnException("Could not read the prepared disc: " + e.getMessage(), e);
      } catch (NoSuchAlgorithmException e) {
        throw new IllegalStateException(e);
      }
    }
    return entries;
  }
}
