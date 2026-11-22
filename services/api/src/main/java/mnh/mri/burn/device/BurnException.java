package mnh.mri.burn.device;

/**
 * A burn failed for a reason the operator can act on. The message is shown in the UI as
 * is, so it must be plain language and must not contain patient data.
 */
public class BurnException extends RuntimeException {

  public BurnException(String message) {
    super(message);
  }

  public BurnException(String message, Throwable cause) {
    super(message, cause);
  }
}
