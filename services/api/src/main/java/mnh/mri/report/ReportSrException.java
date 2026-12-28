package mnh.mri.report;

/** Why a report has no PACS copy. The message is fit to show an administrator: it names no host and no patient. */
public class ReportSrException extends IllegalStateException {

  public ReportSrException(String message) {
    super(message);
  }

  public ReportSrException(String message, Throwable cause) {
    super(message, cause);
  }
}
