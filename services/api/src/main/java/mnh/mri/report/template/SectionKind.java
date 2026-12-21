package mnh.mri.report.template;

/** What a template section is for; drives where its text goes in the report. */
public enum SectionKind {
  CLINICAL,
  TECHNIQUE,
  COMPARISON,
  /** One body region; a template has one per region. */
  FINDINGS,
  /** Goes to the report's separate impression field. */
  IMPRESSION,
  OTHER
}
