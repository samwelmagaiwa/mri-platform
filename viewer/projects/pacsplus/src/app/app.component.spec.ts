import { Dialog } from '@angular/cdk/dialog';
import { Component, signal, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app.component';
import { IdleLockService } from './core/auth/idle-lock.service';
import { PpAuthService } from './core/auth/pp-auth.service';
import { DesktopBridge } from './core/desktop-bridge.service';
import { overlayStacking } from './core/overlay-stacking';
import { PrefsService } from './core/prefs.service';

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
        { provide: DesktopBridge, useValue: { info: () => null, load: async () => {} } },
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
