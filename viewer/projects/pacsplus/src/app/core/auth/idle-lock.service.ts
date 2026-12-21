import { Injectable, NgZone, inject, signal } from '@angular/core';
import { PpAuthService } from './pp-auth.service';
import { sanitizeIdleMinutes } from '../prefs-limits';

const WARNING_SECONDS = 30;
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel'] as const;

/**
 * Signs the user out after a period without input, in every open window (a radiologist
 * working in the viewer keeps the worklist window alive too). Pure UI clock: the server
 * enforces its own token lifetime independently.
 */
@Injectable({ providedIn: 'root' })
export class IdleLockService {
  private readonly auth = inject(PpAuthService);
  private readonly zone = inject(NgZone);
  private readonly channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('pp-activity');

  /** Seconds left in the warning countdown, or null when the user is active. */
  readonly warningSeconds = signal<number | null>(null);

  private limitMs = 15 * 60_000;
  private lastActivity = Date.now();
  private lastBroadcast = 0;
  private timer: ReturnType<typeof setInterval> | null = null;

  start(minutes: number): void {
    this.limitMs = sanitizeIdleMinutes(minutes) * 60_000;
    this.lastActivity = Date.now();
    if (this.timer) return;
    this.zone.runOutsideAngular(() => {
      const touch = () => this.touch(true);
      ACTIVITY_EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true, capture: true }));
      this.channel?.addEventListener('message', () => this.touch(false));
      this.timer = setInterval(() => this.tick(), 1000);
    });
  }

  /** Applies a new limit at once; a value that is not a sane number of minutes falls back to the default, never to "no limit". */
  setLimit(minutes: number): void {
    this.limitMs = sanitizeIdleMinutes(minutes) * 60_000;
  }

  /** Keeps the session alive (also used by the warning banner's button). */
  touch(broadcast: boolean): void {
    this.lastActivity = Date.now();
    if (this.warningSeconds() !== null) this.zone.run(() => this.warningSeconds.set(null));
    if (broadcast && this.channel && this.lastActivity - this.lastBroadcast > 5000) {
      this.lastBroadcast = this.lastActivity;
      this.channel.postMessage('a');
    }
  }

  private tick(): void {
    if (!this.auth.isLoggedIn()) {
      if (this.warningSeconds() !== null) this.zone.run(() => this.warningSeconds.set(null));
      return;
    }
    const idleMs = Date.now() - this.lastActivity;
    const remaining = Math.ceil((this.limitMs - idleMs) / 1000);
    this.zone.run(() => {
      if (remaining <= 0) {
        this.warningSeconds.set(null);
        this.auth.logout('idle');
      } else if (remaining <= WARNING_SECONDS) {
        this.warningSeconds.set(remaining);
      }
    });
  }
}
