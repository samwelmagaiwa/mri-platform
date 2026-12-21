import { ChangeDetectionStrategy, Component, OnInit, effect, inject } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import { RouterOutlet } from '@angular/router';
import { DesktopBridge } from './core/desktop-bridge.service';
import { PpAuthService } from './core/auth/pp-auth.service';
import { IdleLockService } from './core/auth/idle-lock.service';
import { PrefsService } from './core/prefs.service';
import { TPipe } from './core/i18n/t.pipe';

@Component({
  selector: 'pp-root',
  standalone: true,
  imports: [RouterOutlet, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <router-outlet />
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
    .insecure { position: fixed; left: 8px; top: 7px; font-size: 10px; color: var(--pp-warn); opacity: .85; pointer-events: none; z-index: 4000; }
    .idle-backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, .6); display: flex; align-items: center; justify-content: center; z-index: 5000; }
    .idle-box { background: var(--pp-bg-panel); border: 1px solid #1a1a1c; padding: 18px 24px; min-width: 320px; box-shadow: 0 8px 30px rgba(0, 0, 0, .6); }
    .idle-box h2 { margin: 0 0 8px; font-size: 14px; }
    .idle-box p { margin: 0 0 14px; color: var(--pp-text-dim); }
  `],
})
export class AppComponent implements OnInit {
  private readonly bridge = inject(DesktopBridge);
  private readonly auth = inject(PpAuthService);
  private readonly prefs = inject(PrefsService);
  readonly idle = inject(IdleLockService);
  private readonly dialogs = inject(Dialog);

  constructor() {
    // The limit is the signed-in user's: it arrives when their preferences load, and changes when they edit or reset them.
    effect(() => this.idle.setLimit(this.prefs.prefs().idleMinutes));
    // Nothing from the last session may stay on screen over the sign-in page (an exam, a report, a patient's name).
    effect(() => { if (!this.auth.isLoggedIn()) this.dialogs.closeAll(); });
  }

  readonly insecure = () => this.bridge.info()?.secureTransport === false && this.auth.isLoggedIn();

  async ngOnInit(): Promise<void> {
    await this.bridge.load();
    this.idle.start(this.prefs.prefs().idleMinutes);
  }
}
