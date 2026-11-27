package mnh.mri.critical.entity;

/**
 * How fast the referring clinician must acknowledge. Deadlines are configurable
 * ({@code critical.ack-minutes.*}); defaults follow common ACR-based hospital policies.
 */
public enum CriticalSeverity {
  /** Immediately life-threatening (e.g. tension pneumothorax, acute bleed): default 60 min. */
  CRITICAL,
  /** Needs action within hours (e.g. new pulmonary embolus, stable): default 6 h. */
  URGENT,
  /** Significant unexpected finding (e.g. suspicious mass): default 72 h. */
  UNEXPECTED
}
