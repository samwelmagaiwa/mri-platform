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
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'viewer', component: FullScreenDialog }]),
        { provide: IdleLockService, useValue: { warningSeconds: signal(null), setLimit: () => {}, start: () => {}, touch: () => {} } },
        { provide: PpAuthService, useValue: { isLoggedIn: () => true } },
        { provide: PrefsService, useValue: { prefs: signal({ idleMinutes: 15 }) } },
        { provide: MessageService, useValue: { confirm: async () => true, alert: async () => {} } },
        {
          provide: DesktopBridge,
          useValue: {
            info: () => null, load: async () => {}, getUpdateState: async () => ({ status: 'idle', current: '1.0.0' }),
            onUpdateState: (cb: (s: UpdateState) => void) => { push = cb; return () => {}; },
            installUpdate: async () => { installs++; },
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
    return { fixture, show, find, installs: () => installs };
  }

  it('announces a new version, offers to install it once ready, and can be put off', async () => {
    const t = await setup();
    expect(t.find('.upd-card')).toBeNull();
    await t.show({ status: 'downloading', current: '1.0.0', version: '1.1.0', progress: 0.4 });
    expect(t.find('.upd-card')?.textContent).toContain('1.1.0');
    expect(t.find('.upd-card .now')).toBeNull();
    t.find('.upd-card .later')!.click();
    t.fixture.detectChanges();
    expect(t.find('.upd-card')).toBeNull();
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
