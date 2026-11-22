package mnh.mri.burn;

import java.util.EnumSet;
import java.util.Set;

/**
 * Lifecycle of a burn job.
 *
 * <pre>
 * QUEUED → PREPARING ─┬──────────────────────→ WRITING → VERIFYING → DONE
 *                     └→ WAITING_FOR_DISC ──↗
 *    every active status ──────────────────→ FAILED | CANCELLED
 * </pre>
 * WAITING_FOR_DISC means the drive has no suitable blank disc; the job carries the operator
 * prompt ("Insert a blank DVD — 1.3 GB needed") until one is inserted. DONE, FAILED and
 * CANCELLED are terminal.
 */
public enum BurnStatus {
  QUEUED("Waiting for the drive", "Waiting for the drive"),
  PREPARING("Preparing disc contents", "Preparing disc contents"),
  WAITING_FOR_DISC("Waiting for a blank disc", "Waiting for a blank disc"),
  WRITING("Writing disc", "Simulating the write (no disc)"),
  VERIFYING("Verifying disc", "Simulating verification (no disc)"),
  DONE("Disc burned and verified", "Simulation finished — no disc was written"),
  FAILED("Failed", "Simulation failed"),
  CANCELLED("Cancelled", "Simulation cancelled");

  /** Statuses that hold the drive. Must match the partial unique index (V24). */
  public static final Set<BurnStatus> ACTIVE =
      EnumSet.of(QUEUED, PREPARING, WAITING_FOR_DISC, WRITING, VERIFYING);

  private final String label;
  private final String simulatedLabel;

  BurnStatus(String label, String simulatedLabel) {
    this.label = label;
    this.simulatedLabel = simulatedLabel;
  }

  public String label() {
    return label;
  }

  /** Label for the operator; a simulated job never reads like a real disc was written. */
  public String label(boolean simulated) {
    return simulated ? simulatedLabel : label;
  }

  public boolean isActive() {
    return ACTIVE.contains(this);
  }

  public boolean canTransitionTo(BurnStatus next) {
    if (next == FAILED || next == CANCELLED) {
      return isActive();
    }
    return switch (this) {
      case QUEUED -> next == PREPARING;
      case PREPARING -> next == WAITING_FOR_DISC || next == WRITING;
      case WAITING_FOR_DISC -> next == WRITING;
      case WRITING -> next == VERIFYING;
      case VERIFYING -> next == DONE;
      case DONE, FAILED, CANCELLED -> false;
    };
  }

  /** @throws IllegalStateException if the state machine does not allow {@code this → next} */
  public void requireTransitionTo(BurnStatus next) {
    if (!canTransitionTo(next)) {
      throw new IllegalStateException("Illegal burn job transition " + this + " → " + next);
    }
  }
}
