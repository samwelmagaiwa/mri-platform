package mnh.mri.mwl.entity;

/**
 * Lifecycle of a worklist entry.
 *
 * <pre>
 * SCHEDULED ──publish──► PUBLISHED ──study arrives──► COMPLETED
 *     │                      │
 *     └──────cancel──────────┴──► CANCELLED      (not done in time) ──► EXPIRED
 * </pre>
 */
public enum WorklistStatus {
  /** Created; not yet visible to scanners (or waiting to be re-published). */
  SCHEDULED,
  /** Visible to scanners in the Orthanc worklist. */
  PUBLISHED,
  /** The matching study arrived; withdrawn from scanners. */
  COMPLETED,
  /** Cancelled by staff; withdrawn from scanners. */
  CANCELLED,
  /** Not performed within the allowed window; withdrawn from scanners. */
  EXPIRED
}
