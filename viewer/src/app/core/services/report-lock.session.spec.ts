import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { LOCK_CHECK_MS, LOCK_IDLE_MS, LOCK_RENEW_MS, ReportLockSession } from './report-lock.session';
import { ReportLock, ReportService } from './report.service';

const FREE: ReportLock = { locked: false, mine: false, holder: null, expiresAt: null };
const MINE: ReportLock = { locked: true, mine: true, holder: 'me', expiresAt: null };
const THEIRS: ReportLock = { locked: true, mine: false, holder: 'dr.amina', expiresAt: null };

describe('ReportLockSession', () => {
  let api: jasmine.SpyObj<ReportService>;
  let session: ReportLockSession;
  let freed: string[];

  /** Lets the promises behind the requests finish. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }

  /** Moves time on in the steps the session itself looks at it. */
  async function pass(ms: number): Promise<void> {
    for (let done = 0; done < ms; done += LOCK_CHECK_MS) {
      jasmine.clock().tick(LOCK_CHECK_MS);
      await settle();
    }
  }

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 0, 1, 8, 0, 0));
    api = jasmine.createSpyObj<ReportService>('ReportService', ['lockState', 'claimLock', 'releaseLock']);
    api.lockState.and.returnValue(of(FREE));
    api.claimLock.and.returnValue(of(MINE));
    api.releaseLock.and.returnValue(of(undefined));
    TestBed.configureTestingModule({ providers: [ReportLockSession, { provide: ReportService, useValue: api }] });
    session = TestBed.inject(ReportLockSession);
    freed = [];
    session.freed.subscribe((id) => freed.push(id));
  });

  afterEach(() => {
    session.watch(null);
    jasmine.clock().uninstall();
  });

  it('does not take a report just because it is on screen', async () => {
    session.watch('study-1');
    await pass(LOCK_RENEW_MS);

    expect(api.claimLock).not.toHaveBeenCalled();
    expect(session.holder()).toBe('');
  });

  it('takes it on the first change, once however fast the user types', async () => {
    session.watch('study-1');
    session.changed();
    session.changed();
    session.changed();
    await settle();
    session.changed();

    expect(api.claimLock.calls.allArgs()).toEqual([['study-1']]);
  });

  it('renews while the user works and gives the report back once they stop', async () => {
    session.watch('study-1');
    session.changed();
    await settle();

    await pass(LOCK_RENEW_MS);
    expect(api.claimLock).toHaveBeenCalledTimes(2);
    expect(api.releaseLock).not.toHaveBeenCalled();

    await pass(LOCK_IDLE_MS);
    expect(api.releaseLock.calls.allArgs()).toEqual([['study-1']]);
    const renewals = api.claimLock.calls.count();
    await pass(LOCK_RENEW_MS * 2);
    expect(api.claimLock).toHaveBeenCalledTimes(renewals);
  });

  it('names whoever else is writing, and says when the report is free again', async () => {
    api.lockState.and.returnValue(of(THEIRS));
    session.watch('study-1');
    await settle();
    expect(session.holder()).toBe('dr.amina');
    expect(freed).toEqual([]);

    api.lockState.and.returnValue(of(FREE));
    await pass(LOCK_CHECK_MS);
    expect(session.holder()).toBe('');
    expect(freed).toEqual(['study-1']);
  });

  it('learns who got there first when its own claim is refused', async () => {
    session.watch('study-1');
    await settle();
    api.claimLock.and.returnValue(throwError(() => new HttpErrorResponse({ status: 423 })));
    api.lockState.and.returnValue(of(THEIRS));

    await expectAsync(session.claim()).toBeResolvedTo(false);
    expect(session.holder()).toBe('dr.amina');
    session.release();
    expect(api.releaseLock).not.toHaveBeenCalled();
  });

  it('does not block writing when the server cannot be asked', async () => {
    api.claimLock.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    api.lockState.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    session.watch('study-1');

    await expectAsync(session.claim()).toBeResolvedTo(true);
    expect(session.holder()).toBe('');
  });

  it('gives a report back when the user moves to another or leaves', async () => {
    session.watch('study-1');
    session.changed();
    await settle();

    session.watch('study-2');
    expect(api.releaseLock.calls.allArgs()).toEqual([['study-1']]);

    session.changed();
    await settle();
    session.ngOnDestroy();
    expect(api.releaseLock.calls.allArgs()).toEqual([['study-1'], ['study-2']]);
  });
});
