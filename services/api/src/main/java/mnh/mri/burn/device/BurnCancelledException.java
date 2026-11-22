package mnh.mri.burn.device;

/** Thrown from inside a stage when the operator cancelled the job. */
public class BurnCancelledException extends RuntimeException {

  public BurnCancelledException() {
    super("Burn cancelled");
  }
}
