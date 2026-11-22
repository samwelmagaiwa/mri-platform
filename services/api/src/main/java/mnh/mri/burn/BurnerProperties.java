package mnh.mri.burn;

import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * Disc burner settings ({@code burner.*}).
 *
 * @param mode            {@code none} (default: burning is unavailable and the UI says so),
 *                        {@code agent} (burn station PC running the Windows burn agent),
 *                        {@code xorriso} (drive on this Linux host) or {@code simulated}
 *                        (development/tests only; refused under the {@code prod} profile)
 * @param drives          drive ids: burn station names for agents (e.g. {@code RADIOLOGY-PC1}),
 *                        device paths such as {@code /dev/sr0} for xorriso
 * @param workDir         staging area for disc trees (needs free space of the largest disc)
 * @param viewerDir       optional folder copied to the disc root, e.g. a portable DICOM viewer
 * @param xorrisoPath     xorriso executable
 * @param commandTimeout  longest a single write or verify may run before it is stopped
 * @param discWaitTimeout how long a job waits for the operator to insert a blank disc
 */
@ConfigurationProperties("burner")
public record BurnerProperties(
    @DefaultValue("none") Mode mode,
    @DefaultValue List<String> drives,
    @DefaultValue("/var/lib/mri/burn") Path workDir,
    Path viewerDir,
    @DefaultValue("xorriso") String xorrisoPath,
    @DefaultValue("2h") Duration commandTimeout,
    @DefaultValue("30m") Duration discWaitTimeout,
    @DefaultValue Agent agent,
    @DefaultValue Simulated simulated) {

  public enum Mode { NONE, AGENT, XORRISO, SIMULATED }

  static final int MIN_AGENT_KEY_LENGTH = 32;

  /**
   * Windows burn agent (scripts/burn-agent) on the PC with the drive.
   *
   * @param key            shared secret the agent sends in X-Burn-Agent-Key (BURN_AGENT_KEY)
   * @param offlineAfter   a station that has not polled for this long is shown offline
   * @param pickupTimeout  how long a job waits for the station to take it
   * @param silenceTimeout a station that stops reporting during a burn for this long fails the job
   */
  public record Agent(
      @DefaultValue("") String key,
      @DefaultValue("20s") Duration offlineAfter,
      @DefaultValue("90s") Duration pickupTimeout,
      @DefaultValue("2m") Duration silenceTimeout) {}

  /**
   * @param writeMbPerSecond simulated write speed (16 MB/s is about a 12x DVD)
   * @param readMbPerSecond  simulated read-back speed
   * @param failStage        {@code write} or {@code verify} to make that stage fail half-way
   */
  public record Simulated(
      @DefaultValue("16") int writeMbPerSecond,
      @DefaultValue("48") int readMbPerSecond,
      @DefaultValue("") String failStage) {}

  public BurnerProperties {
    if (viewerDir != null && viewerDir.toString().isBlank()) {
      viewerDir = null;   // BURNER_VIEWER_DIR= (empty) must not mean "the working directory"
    }
    drives = drives == null ? List.of()
        : drives.stream().map(String::trim).filter(d -> !d.isEmpty()).distinct().toList();
    if (agent == null) {
      agent = new Agent("", Duration.ofSeconds(20), Duration.ofSeconds(90), Duration.ofMinutes(2));
    }
    if (mode == Mode.SIMULATED && drives.isEmpty()) {
      drives = List.of("SIM-1");
    }
    if (mode == Mode.XORRISO) {
      requireDrives(mode, drives, "/dev/sr0");
      for (String drive : drives) {
        if (!drive.matches("/dev/[A-Za-z0-9/_-]+")) {
          throw new IllegalArgumentException("burner.drives entry is not a device path: " + drive);
        }
      }
    }
    if (mode == Mode.AGENT) {
      requireDrives(mode, drives, "RADIOLOGY-PC1");
      for (String drive : drives) {
        if (!drive.matches("[A-Za-z0-9._-]{1,64}")) {
          throw new IllegalArgumentException("burner.drives entry is not a station name "
              + "(letters, digits, . _ -): " + drive);
        }
      }
      if (agent.key() == null || agent.key().length() < MIN_AGENT_KEY_LENGTH) {
        throw new IllegalArgumentException("burner.mode=agent needs burner.agent.key (BURN_AGENT_KEY) of at least "
            + MIN_AGENT_KEY_LENGTH + " characters");
      }
    }
  }

  private static void requireDrives(Mode mode, List<String> drives, String example) {
    if (drives.isEmpty()) {
      throw new IllegalArgumentException("burner.mode=" + mode.name().toLowerCase()
          + " needs burner.drives, e.g. " + example);
    }
  }
}
