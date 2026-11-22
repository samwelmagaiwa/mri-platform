package mnh.mri.research.dto;

/** Size limits for one research export request. */
public final class ResearchExportLimits {
  private ResearchExportLimits() {}

  /** Studies per request; larger cohorts are split into several requests. */
  public static final int MAX_STUDIES = 500;
}
