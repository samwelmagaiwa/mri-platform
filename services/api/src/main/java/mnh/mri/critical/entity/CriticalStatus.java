package mnh.mri.critical.entity;

public enum CriticalStatus {
  /** Waiting for the clinician's acknowledgement; escalates when overdue. */
  OPEN,
  /** Loop closed: the clinician acknowledged (link) or the radiologist documented a call. */
  ACKNOWLEDGED,
  /** Flagged in error (reason required). */
  CANCELLED
}
