import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IdleLockService } from './idle-lock.service';
import { PpAuthService } from './pp-auth.service';

describe('IdleLockService', () => {
  let loggedIn: ReturnType<typeof signal<boolean>>;
  let auth: { isLoggedIn: () => boolean; logout: jasmine.Spy };
  let svc: IdleLockService;
  let now: number;

  const advance = (minutes: number) => { now += minutes * 60_000; jasmine.clock().tick(minutes * 60_000); };

  beforeEach(() => {
    jasmine.clock().install();
    now = Date.now();
    jasmine.clock().mockDate(new Date(now));
    loggedIn = signal(true);
    auth = { isLoggedIn: () => loggedIn(), logout: jasmine.createSpy('logout').and.callFake(() => loggedIn.set(false)) };
    TestBed.configureTestingModule({ providers: [{ provide: PpAuthService, useValue: auth }] });
    svc = TestBed.inject(IdleLockService);
  });

  afterEach(() => jasmine.clock().uninstall());

  it('warns, then signs out as idle once the configured time has passed', () => {
    svc.start(5);
    advance(4);
    expect(auth.logout).not.toHaveBeenCalled();
    advance(0.75); // 4m45s: inside the 30 s warning
    expect(svc.warningSeconds()).not.toBeNull();
    advance(0.5);
    expect(auth.logout).toHaveBeenCalledOnceWith('idle');
  });

  it('applies a new limit to a running session at once (the Preferences box)', () => {
    svc.start(15);
    svc.setLimit(2);
    advance(2.1);
    expect(auth.logout).toHaveBeenCalledOnceWith('idle');
  });

  it('keeps a limit when handed junk instead of stopping the clock', () => {
    svc.start(Number.NaN);
    advance(16);
    expect(auth.logout).toHaveBeenCalledOnceWith('idle'); // fell back to 15 min, not "never"
  });

  it('does not sign out a user who is not signed in', () => {
    svc.start(1);
    loggedIn.set(false);
    advance(5);
    expect(auth.logout).not.toHaveBeenCalled();
  });

  it('input resets the clock', () => {
    svc.start(5);
    advance(4);
    window.dispatchEvent(new Event('keydown'));
    advance(4);
    expect(auth.logout).not.toHaveBeenCalled();
  });
});
