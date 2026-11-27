package mnh.mri.burn.device;

import java.util.concurrent.atomic.AtomicBoolean;

/** Cooperative cancellation flag shared between the API thread and the burn thread. */
public final class CancellationToken {

  private final AtomicBoolean cancelled = new AtomicBoolean();

  public void cancel() {
    cancelled.set(true);
  }

  public boolean isCancelled() {
    return cancelled.get();
  }

  /** @throws BurnCancelledException if cancellation was requested */
  public void throwIfCancelled() {
    if (isCancelled()) {
      throw new BurnCancelledException();
    }
  }
}
