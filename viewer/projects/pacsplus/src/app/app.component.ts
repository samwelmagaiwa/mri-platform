import { ChangeDetectionStrategy, Component, DestroyRef, HostListener, OnInit, effect, inject, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Dialog } from '@angular/cdk/dialog';
import { Router, RouterOutlet } from '@angular/router';
import { DesktopBridge } from './core/desktop-bridge.service';
import { PpAuthService } from './core/auth/pp-auth.service';
import { IdleLockService } from './core/auth/idle-lock.service';
import { PrefsService } from './core/prefs.service';
import { UpdateService } from './core/update.service';
import { UnsavedWork } from './core/unsaved-work.service';
import { ScanLoaderComponent } from '@mri/shared/components/scan-loader/scan-loader.component';
import { TPipe } from './core/i18n/t.pipe';

@Component({
    selector: 'pp-root',
    imports: [RouterOutlet, TPipe, ScanLoaderComponent],
    changeDetection: ChangeDetectionStrategy.Eager,
    template: `
    <div class="stage" [attr.inert]="updates.banner() ? '' : null"><router-outlet /></div>
    <!-- Not over the images: the viewer has Options > Update Check, and the worklist stays open beside it. -->
    @if (updates.notice(); as n) {
      @if (!inViewer() && !updates.banner() && !updates.asking()) {
        <div class="upd-card" role="status">
          <span>{{ (n.ready ? 'upd.noticeReady' : 'upd.noticeDownloading') | t: { version: n.version, percent: n.percent } }}</span>
          @if (n.ready) { <button type="button" class="pp-btn primary now" (click)="updates.installNow()">{{ 'upd.now' | t }}</button> }
          <button type="button" class="pp-btn later" (click)="updates.dismiss()">{{ 'upd.later' | t }}</button>
        </div>
      }
    }
    @if (updates.banner(); as b) {
      <div class="upd-overlay">
        <app-scan-loader [message]="(b.installing ? 'upd.installing' : 'upd.getting') | t: { version: b.version }" [progress]="b.percent" />
        @if (!b.installing) { <button type="button" class="pp-btn cont" (click)="updates.continueWorking()">{{ 'upd.continue' | t }}</button> }
      </div>
    }
    @if (insecure()) {
      <div class="insecure" role="status">{{ 'app.insecure' | t }}</div>
    }
    @if (idle.warningSeconds() !== null) {
      <div class="idle-backdrop">
        <div class="idle-box" role="alertdialog" aria-modal="true" aria-labelledby="idle-title">
          <h2 id="idle-title">{{ 'app.idleTitle' | t }}</h2>
          <p>{{ 'app.idleBody' | t: { seconds: idle.warningSeconds()! } }}</p>
          <button type="button" class="pp-btn primary" (click)="idle.touch(true)">{{ 'app.stay' | t }}</button>
        </div>
      </div>
    }
  `,
    styles: [`
    :host { display: block; height: 100vh; }
    .stage { height: 100%; }
    /* The web viewer's loading backdrop, over everything but the idle warning. */
    .upd-overlay { position: fixed; inset: 0; z-index: 4500; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 24px;
      background: radial-gradient(60% 60% at 50% 45%, rgba(43, 48, 125, .55), transparent 70%), rgba(7, 10, 32, .94); }
    .insecure { position: fixed; left: 8px; top: 7px; font-size: 10px; color: var(--pp-warn); opacity: .85; pointer-events: none; z-index: 4000; }
    .idle-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, .6); display: flex; align-items: center; justify-content: center; z-index: 5000; }
    .idle-box { background: var(--pp-bg-panel); border: 1px solid #1a1a1c; padding: 18px 24px; min-width: 320px; box-shadow: 0 8px 30px rgba(0, 0, 0, .6); }
    .idle-box h2 { margin: 0 0 8px; font-size: 14px; }
    .idle-box p { margin: 0 0 14px; color: var(--pp-text-dim); }
    /* Below dialogs (1000), so it never covers a question the user is answering. */
    .upd-card { position: fixed; right: 10px; bottom: 28px; z-index: 900; display: flex; align-items: center; gap: 10px; max-width: min(560px, 90vw); padding: 10px 14px; background: var(--pp-bg-panel); border: 1px solid #2f6fb3; border-radius: 3px; box-shadow: 0 8px 30px rgba(0, 0, 0, .6); font-size: 12px; }
  `]
})
export class AppComponent implements OnInit {
  private readonly bridge = inject(DesktopBridge);
  private readonly auth = inject(PpAuthService);
  private readonly prefs = inject(PrefsService);
  readonly idle = inject(IdleLockService);
  private readonly dialogs = inject(Dialog);
  private readonly router = inject(Router);
  readonly updates = inject(UpdateService);
  private readonly unsaved = inject(UnsavedWork);

  constructor() {
    // Keys must not reach the screen under the loader (Enter would open a study in the worklist).
    const hold = (e: KeyboardEvent) => {
      if (this.updates.banner() && !(e.target as Element).closest?.('.upd-overlay')) e.stopPropagation();
    };
    window.addEventListener('keydown', hold, true);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('keydown', hold, true));
    // The limit is the signed-in user's: it arrives when their preferences load, and changes when they edit or reset them.
    effect(() => this.idle.setLimit(this.prefs.prefs().idleMinutes));
    // Nothing from the last session may stay on screen over the sign-in page (an exam, a report, a patient's name).
    effect(() => { if (!this.auth.isLoggedIn()) this.dialogs.closeAll(); });
    // A ready update is asked about once, as soon as that interrupts nothing: no unsaved report, no open dialog.
    effect(() => {
      if (this.updates.readyVersion() && !this.unsaved.report()) untracked(() => void this.offerUpdate());
    });
    this.dialogs.afterAllClosed.pipe(takeUntilDestroyed()).subscribe(() => void this.offerUpdate());
  }

  /** An image viewer window may just have been closed. */
  @HostListener('window:focus')
  onWindowFocus(): void { void this.offerUpdate(); }

  private async offerUpdate(): Promise<void> {
    if (this.inViewer() || this.updates.banner() || this.dialogs.openDialogs.length) return;
    await this.updates.offerWhenFree();
  }

  // The address counts too: an update can be reported before the router has arrived at the viewer.
  readonly inViewer = () => this.router.url.startsWith('/viewer') || location.hash.startsWith('#/viewer');

  readonly insecure = () => this.bridge.info()?.secureTransport === false && this.auth.isLoggedIn();

  async ngOnInit(): Promise<void> {
    await this.bridge.load();
    this.idle.start(this.prefs.prefs().idleMinutes);
  }
}
