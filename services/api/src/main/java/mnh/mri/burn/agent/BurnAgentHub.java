package mnh.mri.burn.agent;

import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import mnh.mri.burn.device.BurnSpec;
import mnh.mri.burn.device.DiscBurner.DriveAvailability;
import mnh.mri.burn.device.MediaState;

/**
 * Meeting point between burn jobs (API side) and burn stations (Windows PCs running the
 * burn agent). Stations poll; a job offers one task per station; the station reports
 * phases and progress back; the job reads them. In memory only: a restart fails running
 * jobs anyway (BurnJobService.failInterruptedJobs), and stations simply poll again.
 */
public class BurnAgentHub {

  /** What the station is doing with the task, in the order it normally happens. */
  public enum Phase {
    OFFERED, DOWNLOADING, NEED_DISC, WRITING, VERIFYING, DONE, FAILED, CANCELLED;

    static final Set<Phase> TERMINAL = EnumSet.of(DONE, FAILED, CANCELLED);
    /** Phases a station may report (OFFERED is set by the hub only). */
    public static final Set<Phase> REPORTABLE = EnumSet.complementOf(EnumSet.of(OFFERED));

    public boolean terminal() {
      return TERMINAL.contains(this);
    }
  }

  /** A file on the disc, for the station to check its download and read-back against. */
  public record FileEntry(String path, long size, String sha256) {}

  /** A disc handed to a station. Fields written by one side and read by the other are volatile. */
  public static final class Task {
    private final BurnSpec spec;
    private final List<FileEntry> files;
    private final Instant offeredAt;
    private volatile Phase phase = Phase.OFFERED;
    private volatile double fraction;
    private volatile String message;
    private volatile MediaState media;
    private volatile Instant lastReport;
    private volatile boolean cancel;
    private volatile boolean recheck;
    private volatile boolean released;

    Task(BurnSpec spec, List<FileEntry> files, Instant offeredAt) {
      this.spec = spec;
      this.files = List.copyOf(files);
      this.offeredAt = offeredAt;
    }

    public BurnSpec spec() { return spec; }
    public List<FileEntry> files() { return files; }
    public Instant offeredAt() { return offeredAt; }
    public Phase phase() { return phase; }
    public double fraction() { return fraction; }
    public String message() { return message; }
    public MediaState media() { return media; }
    public Instant lastReport() { return lastReport; }
    public boolean cancelRequested() { return cancel; }

    /** Asks the station to stop at its next report. */
    public void requestCancel() {
      cancel = true;
    }
  }

  /** What the station should do after a report. */
  public record Instruction(boolean cancel, boolean recheck) {}

  private static final class Station {
    volatile Instant lastSeen;
    volatile String recorder;
    volatile boolean testDrive;
    volatile Task task;
  }

  private final Map<String, Station> stations = new ConcurrentHashMap<>();
  private final Clock clock;
  private final Duration offlineAfter;

  public BurnAgentHub(Clock clock, Duration offlineAfter) {
    this.clock = clock;
    this.offlineAfter = offlineAfter;
  }

  // ── Station side ────────────────────────────────────────────────────────────

  /**
   * A station's poll: records that it is alive and returns its pending task, if any.
   *
   * @param recorder  name of the CD/DVD recorder it found, or null when it has none
   * @param testDrive the station runs its built-in test drive (no physical disc)
   */
  public Optional<Task> poll(String drive, String recorder, boolean testDrive) {
    Station s = station(drive);
    s.lastSeen = clock.instant();
    s.recorder = recorder == null || recorder.isBlank() ? null : recorder;
    s.testDrive = testDrive;
    Task t = s.task;
    if (t == null) {
      return Optional.empty();
    }
    if (t.released && (t.phase == Phase.OFFERED || t.phase.terminal())) {
      s.task = null;   // nothing left for the station to finish
      return Optional.empty();
    }
    return Optional.of(t);
  }

  /** A station's progress report on {@code jobId}; unknown jobs are told to stop. */
  public Instruction report(String drive, UUID jobId, Phase phase, double fraction, String message,
      MediaState media) {
    Station s = station(drive);
    s.lastSeen = clock.instant();
    Task t = s.task;
    if (t == null || !t.spec.jobId().equals(jobId)) {
      return new Instruction(true, false);
    }
    if (!t.phase.terminal()) {
      t.phase = phase;
      t.fraction = Double.isNaN(fraction) ? 0 : Math.max(0, Math.min(1, fraction));
      t.message = message;
      t.media = media;
    }
    t.lastReport = clock.instant();
    if (t.released && t.phase.terminal()) {
      s.task = null;
    }
    boolean recheck = t.recheck;
    t.recheck = false;
    return new Instruction(t.cancel, recheck);
  }

  /** Folder to serve as the disc download, if {@code jobId} is the station's current task. */
  public Optional<Path> discSource(String drive, UUID jobId) {
    Task t = station(drive).task;
    return t != null && !t.released && t.spec.jobId().equals(jobId)
        ? Optional.of(t.spec.sourceDir()) : Optional.empty();
  }

  // ── Job side ────────────────────────────────────────────────────────────────

  public Task offer(BurnSpec spec, List<FileEntry> files) {
    Station s = station(spec.drive());
    Task current = s.task;
    if (current != null && !current.released) {
      throw new IllegalStateException("Burn station " + spec.drive() + " already has job " + current.spec.jobId());
    }
    Task t = new Task(spec, files, clock.instant());
    s.task = t;
    return t;
  }

  /** The job has ended: the station is told to stop if it is still working on it. */
  public void release(String drive) {
    Station s = station(drive);
    Task t = s.task;
    if (t == null) {
      return;
    }
    t.released = true;
    if (t.phase == Phase.OFFERED || t.phase.terminal()) {
      s.task = null;
    } else {
      t.cancel = true;
    }
  }

  public void recheck(String drive) {
    Task t = station(drive).task;
    if (t != null) {
      t.recheck = true;
    }
  }

  public DriveAvailability availability(String drive) {
    Station s = stations.get(drive);
    if (s == null || s.lastSeen == null || s.lastSeen.isBefore(clock.instant().minus(offlineAfter))) {
      return DriveAvailability.offline("Burn station " + drive + " is offline. Start the burn agent on that PC "
          + "(see the runbook, \"Disc burner\").");
    }
    if (s.recorder == null) {
      return DriveAvailability.offline("Burn station " + drive + " is online but has no CD/DVD drive.");
    }
    return new DriveAvailability(true, s.testDrive ? "test drive (no disc is written)" : s.recorder);
  }

  public boolean testDrive(String drive) {
    Station s = stations.get(drive);
    return s != null && s.testDrive;
  }

  /** The station's current task, or null. */
  Task currentTask(String drive) {
    return station(drive).task;
  }

  Clock clock() {
    return clock;
  }

  private Station station(String drive) {
    return stations.computeIfAbsent(drive, d -> new Station());
  }
}
