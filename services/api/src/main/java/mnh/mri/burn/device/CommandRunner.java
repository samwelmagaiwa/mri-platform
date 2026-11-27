package mnh.mri.burn.device;

import java.util.List;
import java.util.function.Consumer;

/** Runs an external program; an interface so the xorriso driver can be tested without one. */
public interface CommandRunner {

  /**
   * Runs {@code command} (no shell), passing each output line (stdout and stderr merged)
   * to {@code lines}, and returns the exit code.
   *
   * @throws BurnCancelledException if the token is set while the program runs (it is killed)
   * @throws BurnException if the program cannot be started or exceeds the timeout
   */
  int run(List<String> command, Consumer<String> lines, CancellationToken token);
}
