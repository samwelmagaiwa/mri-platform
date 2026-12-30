import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { Subject, firstValueFrom } from 'rxjs';
import { ReportService } from './report.service';

/** How often the editor looks at who holds the report. */
export const LOCK_CHECK_MS = 10_000;
/** How often a held report is renewed. The server's lease lasts two minutes. */
export const LOCK_RENEW_MS = 30_000;
/** A report nobody has changed for this long is given back, so a forgotten window does not block others. */
export const LOCK_IDLE_MS = 10 * 60_000;

/**
 * One editor's hold on the report on screen, so two people never write the same one. Reading is never blocked:
 * the report is taken when the user first changes it, and given back when they leave it or stop for a while.
 *
 * Provide it on the component that edits, so that leaving the component gives the report back.
 */
@Injectable()
export class ReportLockSession implements OnDestroy {
  private readonly api = inject(ReportService);

  /** Username of somebody else who is writing this report; empty when nobody is. */
  readonly holder = signal('');
  /** The study id, each time a report somebody else was writing becomes free: reload it before editing. */
  readonly freed = new Subject<string>();

  private studyId = '';
  private mine = false;
  private lastChange = 0;
  private lastRenewal = 0;
  private taking: { studyId: string; result: Promise<boolean> } | null = null;
  private timer?: ReturnType<typeof setInterval>;

  /** Follows the report of this study; null stops following. */
  watch(studyId: string | null): void {
    const next = studyId ?? '';
    if (next === this.studyId) return;
    this.release();
    clearInterval(this.timer);
    this.studyId = next;
    this.holder.set('');
    if (!next) return;
    this.timer = setInterval(() => this.tick(), LOCK_CHECK_MS);
    void this.refresh();
  }

  /** Call on every change the user makes to the report. */
  changed(): void {
    this.lastChange = Date.now();
    if (!this.mine) void this.take();
  }

  /** Takes the report before the user starts writing. False when somebody else is writing it. */
  claim(): Promise<boolean> {
    this.lastChange = Date.now();
    return this.take();
  }

  /** Gives the report back, so that others can write it. */
  release(): void {
    if (!this.mine) return;
    this.mine = false;
    this.giveBack(this.studyId);
  }

  /** Reads who is writing the report. */
  async refresh(): Promise<void> {
    const studyId = this.studyId;
    if (!studyId) return;
    try {
      const lock = await firstValueFrom(this.api.lockState(studyId));
      if (studyId !== this.studyId) return;
      const other = lock.locked && !lock.mine ? (lock.holder ?? '') : '';
      if (other) this.mine = false;
      const wasBlocked = this.holder() !== '';
      this.holder.set(other);
      if (wasBlocked && !other) this.freed.next(studyId);
    } catch {
      // Keep what is shown. The server refuses a write it should not accept.
    }
  }

  ngOnDestroy(): void {
    this.watch(null);
  }

  private tick(): void {
    if (!this.mine) {
      void this.refresh();
      return;
    }
    const now = Date.now();
    if (now - this.lastChange >= LOCK_IDLE_MS) this.release();
    else if (now - this.lastRenewal >= LOCK_RENEW_MS) void this.take();
  }

  /** One request at a time for a study, however fast the user types. */
  private take(): Promise<boolean> {
    const studyId = this.studyId;
    if (!studyId) return Promise.resolve(true);
    if (this.taking?.studyId !== studyId) {
      const result: Promise<boolean> = this.request(studyId).finally(() => {
        if (this.taking?.result === result) this.taking = null;
      });
      this.taking = { studyId, result };
    }
    return this.taking.result;
  }

  private async request(studyId: string): Promise<boolean> {
    try {
      await firstValueFrom(this.api.claimLock(studyId));
    } catch (error) {
      // Anything but "somebody else has it" cannot be judged here: the server checks again when saving.
      if ((error as HttpErrorResponse).status !== 423) return true;
      if (studyId === this.studyId) {
        this.mine = false;
        await this.refresh();
      }
      return false;
    }
    if (studyId !== this.studyId) {
      this.giveBack(studyId); // the user left this report while the request was on its way
      return true;
    }
    this.mine = true;
    this.lastRenewal = Date.now();
    this.holder.set('');
    return true;
  }

  private giveBack(studyId: string): void {
    // If this does not arrive, the server's lease runs out by itself.
    this.api.releaseLock(studyId).subscribe({ error: () => {} });
  }
}
