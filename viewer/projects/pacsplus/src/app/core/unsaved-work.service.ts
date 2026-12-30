import { Injectable, signal } from '@angular/core';

/** What a restart of the application would throw away, so that nothing restarts it over someone's typing. */
@Injectable({ providedIn: 'root' })
export class UnsavedWork {
  /** True while the worklist holds a report that is not saved. */
  readonly report = signal(false);
}
