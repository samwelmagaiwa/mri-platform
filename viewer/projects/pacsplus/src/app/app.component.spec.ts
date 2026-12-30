import { Dialog } from '@angular/cdk/dialog';
import { Component, signal, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { UpdateState } from '@desktop/desktop-api';
import { AppComponent } from './app.component';
import { IdleLockService } from './core/auth/idle-lock.service';
import { PpAuthService } from './core/auth/pp-auth.service';
import { DesktopBridge } from './core/desktop-bridge.service';
import { overlayStacking } from './core/overlay-stacking';
import { PrefsService } from './core/prefs.service';
import { MessageService } from './ui/messages.service';

@Component({ changeDetection: ChangeDetectionStrategy.Eager,
 template: '<div style="width: 100vw; height: 100vh">dialog content</div>' })
class FullScreenDialog {}

describe('AppComponent idle warning', () => {
  it('stays on top of an open dialog', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        overlayStacking,
        { provide: IdleLockService, useValue: { warningSeconds: signal(30), setLimit: () => {}, start: () => {}, touch: () => {} } },
        { provide: PpAuthService, useValue: { isLoggedIn: () => true } },
        { provide: PrefsService, useValue: { prefs: signal({ idleMinutes: 15 }) } },
        { provide: DesktopBridge, useValue: { info: () => null, load: async () => {}, onUpdateState: () => () => {}, getUpdateState: async () => ({ status: 'idle', current: '1.0.0' }) } },
      ],
    });
    const fixture = TestBed.createComponent(AppComponent);
    const host = fixture.nativeElement as HTMLElement;
    document.body.appendChild(host);
    const dialog = TestBed.inject(Dialog).open(FullScreenDialog);
    fixture.detectChanges();
    await fixture.whenStable();

    const onTop = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
    expect(onTop?.closest('.idle-backdrop')).withContext('element at the centre of the screen').not.toBeNull();

    dialog.close();
    host.remove();
  });
});

describe('AppComponent update notice', () => {
  async function setup() {
    let push: (s: UpdateState) => void = () => {};
    let installs = 0;
    let postponed = 0;
    let viewer = false;
    let answer = true;
    const asked: string[] = [];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'viewer', component: FullScreenDialog }]),
        { provide: IdleLockService, useValue: { warningSeconds: signal(null), setLimit: () => {}, start: () => {}, touch: () => {} } },
        { provide: PpAuthService, useValue: { isLoggedIn: () => true } },
        { provide: PrefsService, useValue: { prefs: signal({ idleMinutes: 15 }) } },
        { provide: MessageService, useValue: { confirm: async (text: string) => { asked.push(text); return answer; }, alert: async () => {} } },
        {
          provide: DesktopBridge,
          useValue: {
            info: () => null, load: async () => {}, getUpdateState: async () => ({ status: 'idle', current: '1.0.0' }),
            onUpdateState: (cb: (s: UpdateState) => void) => { push = cb; return () => {}; },
            installUpdate: async () => { installs++; return 'started'; }, viewerOpen: async () => viewer, postponeUpdate: async () => { postponed++; },
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(AppComponent);
    const host = fixture.nativeElement as HTMLElement;
    const show = async (s: UpdateState) => { push(s); fixture.detectChanges(); await fixture.whenStable(); };
    const find = (css: string) => host.querySelector<HTMLButtonElement>(css);
    fixture.detectChanges();
    await fixture.whenStable();
    return {
      fixture, show, find, asked, push: (s: UpdateState) => push(s), installs: () => installs, postponed: () => postponed,
      openViewer: (open: boolean) => { viewer = open; }, chooseLater: () => { answer = false; },
    };
  }

  it('asks as soon as a new version is ready, once', async () => {
    const t = await setup();
    t.chooseLater();
    await t.show({ status: 'ready', current: '1.0.0', version: '1.1.0' });
    await t.show({ status: 'ready', current: '1.0.0', version: '1.1.0' });
    expect(t.asked.length).toBe(1);
    expect(t.installs()).toBe(0);
    expect(t.find('.upd-card')).toBeNull();
  });

  it('does not ask while the image viewer is open, and asks once it is closed', async () => {
    const t = await setup();
    t.openViewer(true);
    await t.show({ status: 'ready', current: '1.0.0', version: '1.1.0' });
    expect(t.asked.length).toBe(0);
    t.openViewer(false);
    window.dispatchEvent(new Event('focus'));
    await t.fixture.whenStable();
    expect(t.asked.length).toBe(1);
  });

  it('covers the screen while it fetches and installs, and keeps the keys from what is underneath', async () => {
    const t = await setup();
    // Not t.show(): the loader's timer keeps the fixture from ever being "stable" while it is on screen.
    const show = (state: UpdateState) => { t.push(state); t.fixture.detectChanges(); };
    const keys: string[] = [];
    const listen = (e: KeyboardEvent) => keys.push(e.key);
    window.addEventListener('keydown', listen);
    try {
      show({ status: 'downloading', current: '1.0.0', version: '1.1.0', progress: 0.4, onOpen: true });
      expect(t.find('.upd-overlay')?.textContent).toContain('40%');
      expect(t.find('.stage')?.hasAttribute('inert')).toBeTrue();
      expect(t.find('.upd-card')).toBeNull();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(keys).toEqual([]);
      t.find('.upd-overlay .cont')!.click();
      expect(t.postponed()).toBe(1);
      show({ status: 'installing', current: '1.0.0', version: '1.1.0' });
      expect(t.find('.upd-overlay')?.textContent).toContain('1.1.0');
      expect(t.find('.upd-overlay .cont')).toBeNull();
      show({ status: 'ready', current: '1.0.0', version: '1.1.0' });
      expect(t.find('.upd-overlay')).toBeNull();
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(keys).toEqual(['Enter']);
    } finally {
      window.removeEventListener('keydown', listen);
    }
  });

  it('announces a new version, offers to install it once ready, and can be put off', async () => {
    const t = await setup();
    expect(t.find('.upd-card')).toBeNull();
    await t.show({ status: 'downloading', current: '1.0.0', version: '1.1.0', progress: 0.4 });
    expect(t.find('.upd-card')?.textContent).toContain('1.1.0');
    expect(t.find('.upd-card .now')).toBeNull();
    t.find('.upd-card .later')!.click();
    t.fixture.detectChanges();
    expect(t.find('.upd-card')).toBeNull();
    t.openViewer(true); // the question waits, so the card is what there is to click
    await t.show({ status: 'ready', current: '1.0.0', version: '1.1.0' });
    t.find('.upd-card .now')!.click();
    await t.fixture.whenStable();
    expect(t.installs()).toBe(1);
  });

  it('stays off the image viewer', async () => {
    const t = await setup();
    await TestBed.inject(Router).navigateByUrl('/viewer');
    await t.show({ status: 'ready', current: '1.0.0', version: '1.1.0' });
    expect(t.find('.upd-card')).toBeNull();
  });
});
