package mnh.mri.mwl;

import org.springframework.context.ApplicationEvent;

/** Signals that a worklist sync should run immediately (e.g. a STAT order just arrived). */
public class SyncNowEvent extends ApplicationEvent {
  public SyncNowEvent(Object source) {
    super(source);
  }
}
