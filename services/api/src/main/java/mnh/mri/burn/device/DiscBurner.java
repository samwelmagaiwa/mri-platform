package mnh.mri.burn.device;

import java.util.function.Consumer;
import java.util.function.DoubleConsumer;

/**
 * Writes a prepared directory tree to a disc and reads it back.
 *
 * <p>A burn calls, in order: {@link #stage}, {@link #awaitBlankDisc}, {@link #write},
 * {@link #verify}, and finally {@link #release} whatever happened. Implementations report
 * progress as a 0..1 fraction of the current step, check the token often, throw
 * {@link BurnCancelledException} when it is set, and throw {@link BurnException} with an
 * operator-readable message on any failure. They never report success for a disc they did
 * not write and verify.
 */
public interface DiscBurner {

  /** Short name shown to users: {@code xorriso}, {@code agent} or {@code simulated}. */
  String name();

  /** {@code true} if no physical disc is written (development and tests). */
  boolean simulated();

  /** Whether a burn on {@code drive} would be simulated (an agent may run a test drive). */
  default boolean simulatedOn(String drive) {
    return simulated();
  }

  /** Whether {@code drive} can take a burn now (a remote burn station may be offline). */
  default DriveAvailability availability(String drive) {
    return DriveAvailability.READY;
  }

  /** Hands the prepared disc to the machine that burns it (end of PREPARING). Default: nothing. */
  default void stage(BurnSpec spec, DoubleConsumer progress, CancellationToken token) {}

  /**
   * Blocks until a blank disc with room for {@code spec} is in the drive. While it is not,
   * calls {@code prompt} with operator text each time the situation changes. Default:
   * returns at once ({@link #write} checks the disc itself).
   */
  default void awaitBlankDisc(BurnSpec spec, Consumer<String> prompt, CancellationToken token) {}

  /** Checks for a blank disc with enough space, then writes and closes the disc. */
  void write(BurnSpec spec, DoubleConsumer progress, CancellationToken token);

  /** Reads every file back from the disc and compares it with what was written. */
  void verify(BurnSpec spec, DoubleConsumer progress, CancellationToken token);

  /** The operator says the disc is in: look again now instead of at the next poll. */
  default void recheck(String drive) {}

  /** Opens the tray so the operator can take the disc. Best effort, never throws. */
  default void eject(String drive) {}

  /** The job on {@code drive} has ended (any outcome): drop anything still pending. Never throws. */
  default void release(String drive) {}

  /** Whether a drive can take a burn, and why not. */
  record DriveAvailability(boolean ready, String detail) {
    public static final DriveAvailability READY = new DriveAvailability(true, null);

    public static DriveAvailability offline(String detail) {
      return new DriveAvailability(false, detail);
    }
  }
}
