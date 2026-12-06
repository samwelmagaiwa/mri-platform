import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

/** Allows any component to request a sidenav toggle without circular deps. */
@Injectable({ providedIn: 'root' })
export class LayoutService {
  private readonly toggleSource = new Subject<void>();
  readonly sidenavToggle$ = this.toggleSource.asObservable();

  triggerSidenavToggle(): void {
    this.toggleSource.next();
  }
}
