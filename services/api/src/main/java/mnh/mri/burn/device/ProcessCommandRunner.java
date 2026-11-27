package mnh.mri.burn.device;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/** {@link CommandRunner} on {@link ProcessBuilder}; kills the process on cancel or timeout. */
public class ProcessCommandRunner implements CommandRunner {

  private static final Logger log = LoggerFactory.getLogger(ProcessCommandRunner.class);
  private static final long POLL_MS = 250;

  private final Duration timeout;

  public ProcessCommandRunner(Duration timeout) {
    this.timeout = timeout;
  }

  @Override
  public int run(List<String> command, Consumer<String> lines, CancellationToken token) {
    Process process;
    try {
      process = new ProcessBuilder(command).redirectErrorStream(true).start();
    } catch (IOException e) {
      throw new BurnException("Cannot start " + command.get(0)
          + ". Is it installed on the server? (" + e.getMessage() + ")", e);
    }
    Thread reader = Thread.ofVirtual().start(() -> pump(process, lines));
    long deadline = System.nanoTime() + timeout.toNanos();
    try {
      while (!process.waitFor(POLL_MS, TimeUnit.MILLISECONDS)) {
        if (token.isCancelled()) {
          kill(process);
          throw new BurnCancelledException();
        }
        if (System.nanoTime() > deadline) {
          kill(process);
          throw new BurnException(command.get(0) + " did not finish within " + timeout.toMinutes()
              + " minutes and was stopped.");
        }
      }
      reader.join(Duration.ofSeconds(5));
      return process.exitValue();
    } catch (InterruptedException e) {
      kill(process);
      Thread.currentThread().interrupt();
      throw new BurnException("The burn was interrupted (server shutting down).", e);
    }
  }

  private static void pump(Process process, Consumer<String> lines) {
    try (BufferedReader in = new BufferedReader(
        new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
      String line;
      while ((line = in.readLine()) != null) {
        lines.accept(line);
      }
    } catch (IOException | RuntimeException e) {
      log.debug("Stopped reading process output: {}", e.getMessage());
    }
  }

  private static void kill(Process process) {
    process.destroy();
    try {
      if (!process.waitFor(10, TimeUnit.SECONDS)) {
        process.destroyForcibly();
      }
    } catch (InterruptedException e) {
      process.destroyForcibly();
      Thread.currentThread().interrupt();
    }
  }
}
