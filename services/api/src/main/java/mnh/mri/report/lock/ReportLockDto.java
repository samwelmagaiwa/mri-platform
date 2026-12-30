package mnh.mri.report.lock;

import java.time.Instant;

/**
 * The editing state of a report.
 *
 * @param locked somebody is editing it
 * @param mine that somebody is the caller
 * @param holder their username, null when nobody is
 * @param expiresAt when the lease runs out unless renewed, null when nobody holds it
 */
public record ReportLockDto(boolean locked, boolean mine, String holder, Instant expiresAt) {

  static final ReportLockDto FREE = new ReportLockDto(false, false, null, null);
}
