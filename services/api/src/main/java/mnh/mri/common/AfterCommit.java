package mnh.mri.common;

import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Work that must only happen once the current transaction has committed, such as sending a notification. */
public final class AfterCommit {

  private AfterCommit() {}

  /**
   * Runs {@code action} after the current transaction commits, and not at all if it rolls back.
   *
   * <p>The action is still on the committing thread. Hand anything it passes to another thread as plain values or
   * ids: entities and their lazy proxies belong to this thread's Hibernate session.
   *
   * @throws IllegalStateException when no transaction is active
   */
  public static void run(Runnable action) {
    TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
      @Override
      public void afterCommit() {
        action.run();
      }
    });
  }
}
