import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PpAuthService } from './auth/pp-auth.service';
import { PrefsService } from './prefs.service';

/** What a hand-edited or corrupted preferences entry may do. */
describe('PrefsService stored values', () => {
  const user = signal<{ username: string; roles: string[] } | null>({ username: 'reader2', roles: [] });

  function load(stored: unknown) {
    localStorage.setItem('pp.prefs.reader2', JSON.stringify(stored));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: PpAuthService, useValue: { user } }] });
    const prefs = TestBed.inject(PrefsService);
    TestBed.flushEffects();
    return prefs.prefs();
  }

  beforeEach(() => localStorage.clear());

  it('keeps valid values', () => {
    const p = load({ idleMinutes: 30, wheelForward: false, realSizePitchMm: 0.28 });
    expect([p.idleMinutes, p.wheelForward, p.realSizePitchMm]).toEqual([30, false, 0.28]);
  });

  it('cannot be used to switch the idle sign-out off', () => {
    expect(load({ idleMinutes: 'never' }).idleMinutes).toBe(15);
    expect(load({ idleMinutes: null }).idleMinutes).toBe(15);
    expect(load({ idleMinutes: 99999 }).idleMinutes).toBe(120);
    expect(load({ idleMinutes: -1 }).idleMinutes).toBe(1);
  });

  it('drops a pixel size that would break Real Size and a wheel setting that is not a boolean', () => {
    const p = load({ realSizePitchMm: -3, wheelForward: 'yes' });
    expect(p.realSizePitchMm).toBeNull();
    expect(p.wheelForward).toBeTrue();
  });

  it('keeps a known 3D quality and drops anything else', () => {
    expect(load({ vrQuality: 'ultra' }).vrQuality).toBe('ultra');
    for (const bad of ['max', '', null, 3, { a: 1 }, '<b>x</b>']) expect(load({ vrQuality: bad }).vrQuality).withContext(String(bad)).toBeUndefined();
  });

  it('keeps a known MPR layout and drops anything else', () => {
    expect(load({ mprLayout: 'three-d' }).mprLayout).toBe('three-d');
    for (const bad of ['four_up', '', 'x; color:red', null, 1, [], '__proto__']) expect(load({ mprLayout: bad }).mprLayout).withContext(String(bad)).toBeUndefined();
  });

  it('falls back to the defaults when the entry is not even JSON', () => {
    localStorage.setItem('pp.prefs.reader2', '{not json');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: PpAuthService, useValue: { user } }] });
    const prefs = TestBed.inject(PrefsService);
    TestBed.flushEffects();
    expect(prefs.prefs().idleMinutes).toBe(15);
  });
});
