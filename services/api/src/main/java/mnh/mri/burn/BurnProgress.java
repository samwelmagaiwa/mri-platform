package mnh.mri.burn;

/**
 * Maps a stage and how far that stage has got onto one overall percentage, so the bar
 * moves forward steadily through the whole burn.
 *
 * <pre>
 * PREPARING   0 – 25 %   export from the PACS into the disc layout (and hand-off to a burn station)
 * WAITING_FOR_DISC 25 %  no suitable blank disc in the drive yet
 * WRITING    25 – 75 %   burning
 * VERIFYING  75 – 99 %   reading the disc back
 * DONE          100 %    only once verification has passed
 * </pre>
 */
public final class BurnProgress {

  private BurnProgress() {}

  /**
   * @param stageFraction 0..1 within the stage; out-of-range and NaN values are clamped
   * @throws IllegalArgumentException for FAILED / CANCELLED, which keep the last value
   */
  public static int overall(BurnStatus status, double stageFraction) {
    double f = Double.isNaN(stageFraction) ? 0 : Math.max(0, Math.min(1, stageFraction));
    return switch (status) {
      case QUEUED -> 0;
      case PREPARING -> span(0, 25, f);
      case WAITING_FOR_DISC -> 25;
      case WRITING -> span(25, 75, f);
      case VERIFYING -> span(75, 99, f);
      case DONE -> 100;
      case FAILED, CANCELLED ->
          throw new IllegalArgumentException(status + " has no progress of its own");
    };
  }

  /** Rounds down so a stage never shows its end value before it has really finished. */
  private static int span(int from, int to, double fraction) {
    return from + (int) Math.floor((to - from) * fraction);
  }
}
