import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PpAuthService } from './auth/pp-auth.service';
import { I18nService } from './i18n/i18n.service';
import { PrefsService } from './prefs.service';

describe('PrefsService language', () => {
  const user = signal<{ username: string; roles: string[] } | null>({ username: 'reader1', roles: [] });

  function setup() {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: PpAuthService, useValue: { user } }] });
    const prefs = TestBed.inject(PrefsService);
    const i18n = TestBed.inject(I18nService);
    TestBed.flushEffects();
    return { prefs, i18n };
  }

  beforeEach(() => {
    localStorage.clear();
    user.set({ username: 'reader1', roles: [] });
  });

  it('defaults to English and stores nothing until the user chooses', () => {
    const { prefs, i18n } = setup();
    expect(i18n.lang()).toBe('en');
    expect(prefs.prefs().language).toBeUndefined();
  });

  it('persists the chosen language per user and applies it', () => {
    const { prefs, i18n } = setup();
    prefs.patch({ language: 'sw' });
    TestBed.flushEffects();
    expect(i18n.lang()).toBe('sw');
    expect(JSON.parse(localStorage.getItem('pp.prefs.reader1') ?? '{}').language).toBe('sw');
  });

  it('restores the stored language when the user signs in', () => {
    localStorage.setItem('pp.prefs.reader1', JSON.stringify({ language: 'sw' }));
    const { i18n } = setup();
    expect(i18n.lang()).toBe('sw');
  });

  it('ignores a stored language it does not know', () => {
    localStorage.setItem('pp.prefs.reader1', JSON.stringify({ language: '<b>x</b>' }));
    const { prefs, i18n } = setup();
    expect(i18n.lang()).toBe('en');
    expect(prefs.prefs().language).toBeUndefined();
  });

  it('keeps the sign-in screen language for a user who never chose one, and keeps the choice on reset', () => {
    const { prefs, i18n } = setup();
    i18n.setLang('sw'); // chosen on the sign-in screen
    TestBed.flushEffects();
    expect(prefs.prefs().language).toBeUndefined();
    expect(i18n.lang()).toBe('sw');
    prefs.patch({ language: 'sw' });
    prefs.resetAll();
    expect(prefs.prefs().language).toBe('sw');
  });
});
