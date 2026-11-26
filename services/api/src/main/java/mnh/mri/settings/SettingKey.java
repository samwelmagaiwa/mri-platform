package mnh.mri.settings;

/**
 * Hospital policy settings editable on the System Settings page. Each one has a default from
 * {@code .env} / application.yml ({@link #property}), falling back to {@link #fallback}, and limits
 * that a saved value must respect. Every setting here is read when it is used, so a change takes
 * effect without a restart.
 */
public enum SettingKey {

  HOSPITAL_NAME(Category.REPORTS, Type.TEXT, "hospital.name", "Muhimbili National Hospital",
      "Hospital name", "At the top of every PDF report, on report verification and on patient discs.", 2, 120),
  HOSPITAL_DEPARTMENT(Category.REPORTS, Type.TEXT, "hospital.department",
      "Department of Radiology and Medical Imaging",
      "Department", "Under the hospital name on PDF reports.", 2, 120),
  HOSPITAL_ADDRESS(Category.REPORTS, Type.TEXT, "hospital.address", "P.O. Box 65000, Dar es Salaam, Tanzania",
      "Address", "Postal address in the report header.", 2, 200),

  CRITICAL_ACK_MINUTES(Category.CRITICAL, Type.MINUTES, "critical.ack-minutes.critical", "60",
      "Critical: acknowledge within", "Deadline for the referring clinician to acknowledge a critical finding.",
      5, 1_440),
  URGENT_ACK_MINUTES(Category.CRITICAL, Type.MINUTES, "critical.ack-minutes.urgent", "360",
      "Urgent: acknowledge within", "Deadline for an urgent finding.", 15, 10_080),
  UNEXPECTED_ACK_MINUTES(Category.CRITICAL, Type.MINUTES, "critical.ack-minutes.unexpected", "4320",
      "Unexpected: acknowledge within", "Deadline for an unexpected, non-urgent finding.", 60, 43_200),
  CRITICAL_ESCALATE_MINUTES(Category.CRITICAL, Type.MINUTES, "critical.escalate-every-minutes.critical", "15",
      "Critical: repeat escalation every", "After the deadline, the escalation list is emailed again at this interval.",
      5, 240),
  URGENT_ESCALATE_MINUTES(Category.CRITICAL, Type.MINUTES, "critical.escalate-every-minutes.urgent", "60",
      "Urgent: repeat escalation every", "Escalation interval for urgent findings.", 5, 1_440),
  UNEXPECTED_ESCALATE_MINUTES(Category.CRITICAL, Type.MINUTES, "critical.escalate-every-minutes.unexpected", "720",
      "Unexpected: repeat escalation every", "Escalation interval for unexpected findings.", 15, 10_080),
  CRITICAL_LINK_VALID_DAYS(Category.CRITICAL, Type.DAYS, "critical.link-valid-days", "7",
      "Acknowledgement link valid for", "How long the link in the clinician's email works. Applies to new results.",
      1, 30),
  CRITICAL_ESCALATION_EMAILS(Category.CRITICAL, Type.EMAIL_LIST, "critical.escalation-emails", "",
      "Escalation emails", "Duty radiologist, head of department, quality office: emailed when a result is overdue.",
      0, 20),

  MWL_EXPIRE_AFTER_HOURS(Category.WORKLIST, Type.HOURS, "mwl.expire-after-hours", "36",
      "Withdraw unscanned bookings after", "A booked exam not scanned within this time is withdrawn as Expired.",
      2, 336),
  MWL_PUBLISH_AHEAD_DAYS(Category.WORKLIST, Type.DAYS, "mwl.publish-ahead-days", "7",
      "Publish bookings ahead", "Bookings further in the future are sent to the scanners later.", 1, 60),

  INFERENCE_JOB_TIMEOUT_MINUTES(Category.AI, Type.MINUTES, "inference.job-timeout-minutes", "360",
      "Give up on an AI job after", "A job still running after this time is marked failed so it can be rerun.",
      10, 2_880);

  /** Settings page sections, in display order. */
  public enum Category {
    REPORTS("Reports & hospital identity"),
    CRITICAL("Critical results"),
    WORKLIST("Scanner worklist"),
    AI("AI analysis");

    public final String label;

    Category(String label) {
      this.label = label;
    }
  }

  /** How a value is entered and checked. For EMAIL_LIST, min/max bound the number of addresses. */
  public enum Type {
    TEXT(""), MINUTES("minutes"), HOURS("hours"), DAYS("days"), EMAIL_LIST("");

    public final String unit;

    Type(String unit) {
      this.unit = unit;
    }

    public boolean isNumber() {
      return this == MINUTES || this == HOURS || this == DAYS;
    }
  }

  public final Category category;
  public final Type type;
  /** Spring property holding the .env / application.yml default. */
  public final String property;
  /** Used if the property is missing or invalid. */
  public final String fallback;
  public final String label;
  public final String description;
  public final int min;
  public final int max;

  SettingKey(Category category, Type type, String property, String fallback, String label, String description,
      int min, int max) {
    this.category = category;
    this.type = type;
    this.property = property;
    this.fallback = fallback;
    this.label = label;
    this.description = description;
    this.min = min;
    this.max = max;
  }
}
