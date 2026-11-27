package mnh.mri.burn.device;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.OptionalDouble;
import java.util.OptionalLong;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;
import java.util.function.DoubleConsumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import mnh.mri.burn.DiscCapacity;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Burns with GNU xorriso (libburn) on a Linux host with an optical drive.
 *
 * <ol>
 *   <li>Probe: the disc must be blank and have room ({@code -tell_media_space}). Until it is,
 *       the job waits with an operator prompt. Used or appendable discs are never blanked or
 *       multi-sessioned.
 *   <li>Write: ISO 9660 + Joliet, the MD5 of every file recorded in the image ({@code -md5 on}),
 *       disc closed ({@code -close on}) so any drive or PC can read it.
 *   <li>Verify: {@code -check_md5_r} reads every file back from the disc and compares it with
 *       the recorded MD5; any mismatch fails the job.
 * </ol>
 * Arguments are passed without a shell; the drive comes from configuration, never from a request.
 */
public class XorrisoDiscBurner implements DiscBurner {

  private static final Logger log = LoggerFactory.getLogger(XorrisoDiscBurner.class);

  /** Default pacifier: {@code xorriso : UPDATE : Writing:  32768s   9.6%  fifo 100% ...}. */
  static final Pattern WRITE_PERCENT = Pattern.compile("Writing:\\s+\\d+s\\s+(\\d+(?:\\.\\d+)?)%");
  /** mkisofs-style pacifier: {@code 12.50% done, estimate finish ...}. */
  static final Pattern DONE_PERCENT = Pattern.compile("(\\d+(?:\\.\\d+)?)% done");
  /** {@code -check_md5_r} pacifier: {@code 123456789 content bytes read in 12 seconds}. */
  static final Pattern VERIFY_BYTES = Pattern.compile("(\\d+) content bytes read");
  static final Pattern MEDIA_SPACE = Pattern.compile("Media space\\s*:\\s*(\\d+)s");
  static final Pattern MEDIA_STATUS = Pattern.compile("Media status\\s*:\\s*(.+)");
  static final Pattern MEDIA_CURRENT = Pattern.compile("Media current\\s*:\\s*(.+)");

  private final String executable;
  private final CommandRunner runner;
  private final Duration discWaitTimeout;
  private final Duration pollInterval;

  /**
   * @param discWaitTimeout how long to wait for the operator to insert a suitable disc
   * @param pollInterval    how often to look at the drive while waiting
   */
  public XorrisoDiscBurner(String executable, CommandRunner runner, Duration discWaitTimeout, Duration pollInterval) {
    this.executable = executable;
    this.runner = runner;
    this.discWaitTimeout = discWaitTimeout;
    this.pollInterval = pollInterval;
  }

  @Override
  public String name() {
    return "xorriso";
  }

  @Override
  public boolean simulated() {
    return false;
  }

  @Override
  public void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
    checkBlankDiscWithRoom(spec, token);
    progress.accept(0);
    List<String> problems = new ArrayList<>();
    int exit = runner.run(writeCommand(spec), line -> {
      parseWriteFraction(line).ifPresent(progress::accept);
      collectProblem(line, problems);
    }, token);
    if (exit != 0) {
      throw new BurnException("Writing the disc failed" + detail(problems)
          + ". The disc is probably unusable; insert a new blank disc and try again.");
    }
    progress.accept(1);
  }

  @Override
  public void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {
    progress.accept(0);
    List<String> problems = new ArrayList<>();
    AtomicBoolean mismatch = new AtomicBoolean();
    int exit = runner.run(verifyCommand(spec), line -> {
      parseVerifiedBytes(line).ifPresent(bytes ->
          progress.accept(spec.contentBytes() == 0 ? 1 : (double) bytes / spec.contentBytes()));
      if (line.contains("MISMATCH")) {
        mismatch.set(true);
      }
      collectProblem(line, problems);
    }, token);
    if (exit != 0 || mismatch.get()) {
      throw new BurnException("Verification failed: the data read back from the disc does not match"
          + detail(problems) + ". Do not give this disc to the patient; burn a new one.");
    }
    progress.accept(1);
  }

  @Override
  public void eject(String drive) {
    try {
      runner.run(List.of(executable, "-outdev", drive, "-eject", "all"), line -> { }, new CancellationToken());
    } catch (RuntimeException e) {
      log.warn("Could not eject {}: {}", drive, e.getMessage());
    }
  }

  @Override
  public void awaitBlankDisc(BurnSpec spec, Consumer<String> prompt, CancellationToken token) {
    long deadline = System.nanoTime() + discWaitTimeout.toNanos();
    String shown = null;
    while (true) {
      Optional<String> problem = DiscPrompts.problem(probe(spec.drive(), token), spec.media(), spec.footprintBytes());
      if (problem.isEmpty()) {
        return;
      }
      if (!problem.get().equals(shown)) {
        shown = problem.get();
        prompt.accept(shown);
      }
      if (System.nanoTime() > deadline) {
        throw new BurnException("No suitable blank disc was inserted within " + discWaitTimeout.toMinutes()
            + " minutes. Start the burn again when you have a blank " + DiscPrompts.mediaWord(spec.media()) + ".");
      }
      pause(token);
    }
  }

  /** Last check right before writing: the disc may have been swapped after the wait. */
  void checkBlankDiscWithRoom(BurnSpec spec, CancellationToken token) {
    DiscPrompts.problem(probe(spec.drive(), token), spec.media(), spec.footprintBytes()).ifPresent(problem -> {
      throw new BurnException(problem + " (drive " + spec.drive() + ").");
    });
  }

  /** Disc state from {@code xorriso -outdev <drive> -tell_media_space}. */
  MediaState probe(String drive, CancellationToken token) {
    AtomicReference<String> status = new AtomicReference<>();
    AtomicReference<String> type = new AtomicReference<>();
    AtomicReference<Long> freeSectors = new AtomicReference<>();
    runner.run(probeCommand(drive), line -> {
      Matcher s = MEDIA_STATUS.matcher(line);
      if (s.find()) {
        status.set(s.group(1).trim());
      }
      Matcher c = MEDIA_CURRENT.matcher(line);
      if (c.find()) {
        type.set(c.group(1).trim());
      }
      Matcher m = MEDIA_SPACE.matcher(line);
      if (m.find()) {
        freeSectors.set(Long.parseLong(m.group(1)));
      }
    }, token);
    String media = status.get();
    if (media == null || media.contains("not present") || media.contains("unsuitable")) {
      return MediaState.empty();
    }
    long free = freeSectors.get() == null ? 0 : freeSectors.get() * DiscCapacity.SECTOR_BYTES;
    return new MediaState(true, media.contains("is blank"), free, type.get());
  }

  private void pause(CancellationToken token) {
    long until = System.nanoTime() + pollInterval.toNanos();
    while (System.nanoTime() < until) {
      token.throwIfCancelled();
      try {
        Thread.sleep(Math.min(200, Math.max(1, pollInterval.toMillis())));
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        throw new BurnException("The burn was interrupted (server shutting down).", e);
      }
    }
  }

  List<String> probeCommand(String drive) {
    return List.of(executable, "-outdev", drive, "-tell_media_space");
  }

  List<String> writeCommand(BurnSpec spec) {
    return List.of(executable,
        "-report_about", "UPDATE",
        "-abort_on", "FAILURE",
        "-return_with", "SORRY", "32",
        "-outdev", spec.drive(),
        "-volid", spec.volumeId(),
        "-joliet", "on",
        "-md5", "on",
        "-close", "on",
        "-padding", "300k",
        "-map", spec.sourceDir().toAbsolutePath().toString(), "/",
        "-commit");
  }

  List<String> verifyCommand(BurnSpec spec) {
    return List.of(executable,
        "-report_about", "UPDATE",
        "-abort_on", "FAILURE",
        "-return_with", "SORRY", "32",
        "-indev", spec.drive(),
        "-check_md5_r", "SORRY", "/", "--");
  }

  static OptionalDouble parseWriteFraction(String line) {
    Matcher m = WRITE_PERCENT.matcher(line);
    if (!m.find()) {
      m = DONE_PERCENT.matcher(line);
      if (!m.find()) {
        return OptionalDouble.empty();
      }
    }
    return OptionalDouble.of(Double.parseDouble(m.group(1)) / 100.0);
  }

  static OptionalLong parseVerifiedBytes(String line) {
    Matcher m = VERIFY_BYTES.matcher(line);
    return m.find() ? OptionalLong.of(Long.parseLong(m.group(1))) : OptionalLong.empty();
  }

  /** Keeps the last few error lines from xorriso for the job's error message. */
  private static void collectProblem(String line, List<String> problems) {
    if (line.contains(": FAILURE :") || line.contains(": SORRY :") || line.contains(": FATAL :")) {
      if (problems.size() == 3) {
        problems.remove(0);
      }
      problems.add(line.replaceFirst("^.*?: (FAILURE|SORRY|FATAL) :\\s*", "").trim());
    }
  }

  private static String detail(List<String> problems) {
    return problems.isEmpty() ? "" : " (" + String.join("; ", problems) + ")";
  }
}
