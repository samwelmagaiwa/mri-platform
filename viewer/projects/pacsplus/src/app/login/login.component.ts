import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import { LANGS } from '../core/i18n/translate';
import type { TranslationKey } from '../core/i18n/en';
import { TitlebarComponent } from '../ui/titlebar.component';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'pp-login',
  standalone: true,
  imports: [FormsModule, TitlebarComponent, IconComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-titlebar [title]="'login.title' | t" />
    <div class="page">
      @if (needsServer()) {
        <form class="card" (ngSubmit)="saveServer()" autocomplete="off">
          <h1><pp-icon name="settings" /> {{ 'login.serverHeading' | t }}</h1>
          <p class="hint">{{ 'login.serverHint' | t }} <code>http://pacs.mloganzila.or.tz</code></p>
          <label>{{ 'login.serverLabel' | t }}
            <input class="pp-input" name="server" [(ngModel)]="serverUrl" placeholder="http://pacs.hospital.local" required autofocus />
          </label>
          @if (serverError()) { <div class="error" role="alert">{{ serverError() }}</div> }
          <button class="pp-btn primary" type="submit" [disabled]="busy()">{{ 'common.save' | t }}</button>
        </form>
      } @else {
        <form class="card" (ngSubmit)="submit()" autocomplete="off">
          <h1><pp-icon name="lock" /> {{ 'login.heading' | t }}</h1>
          @if (notice(); as key) { <div class="notice" role="status">{{ key | t }}</div> }
          <label>{{ 'login.user' | t }}
            <input class="pp-input" name="login" [(ngModel)]="login" autocomplete="username" required autofocus />
          </label>
          <label>{{ 'login.password' | t }}
            <input class="pp-input" name="password" type="password" [(ngModel)]="password" autocomplete="current-password" required />
          </label>
          @if (error(); as key) { <div class="error" role="alert">{{ key | t: errorParams() }}</div> }
          @if (busy()) { <div class="hint" role="status">{{ 'login.contacting' | t: { server: bridge.info()?.serverUrl ?? ('login.theServer' | t) } }}</div> }
          <button class="pp-btn primary" type="submit" [disabled]="busy() || !login || !password">{{ busy() ? ('login.signingIn' | t) : ('login.heading' | t) }}</button>
          @if (bridge.isDesktop) {
            <button class="link" type="button" (click)="changeServer()">{{ 'login.changeServer' | t: { server: bridge.info()?.serverUrl ?? '' } }}</button>
          }
        </form>
      }
      <div class="lang" role="group" [attr.aria-label]="'common.language' | t">
        @for (l of langs; track l.id) {
          <button type="button" class="link" [class.on]="i18n.lang() === l.id" [attr.aria-pressed]="i18n.lang() === l.id" (click)="i18n.setLang(l.id)">{{ l.label }}</button>
        }
      </div>
    </div>`,
  styles: [`
    :host { display: flex; flex-direction: column; height: 100%; }
    .page { flex: 1; display: flex; flex-direction: column; gap: 12px; align-items: center; justify-content: center; background: var(--pp-bg-panel); }
    .card { width: 340px; background: #3c3d41; border: 1px solid #000; box-shadow: 0 8px 30px rgba(0,0,0,.6); padding: 18px 22px 20px; display: flex; flex-direction: column; gap: 10px; }
    h1 { font-size: 15px; font-weight: 600; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
    label { display: flex; flex-direction: column; gap: 3px; color: var(--pp-text-dim); }
    .pp-input { height: 26px; }
    .error { color: #ff8e8a; }
    .notice { color: var(--pp-warn); }
    .hint { margin: 0; color: var(--pp-text-dim); line-height: 1.4; }
    code { color: var(--pp-accent-light); }
    .link { background: none; border: 0; color: var(--pp-accent-light); text-align: left; padding: 0; font-size: 11px; }
    .lang { display: flex; gap: 14px; }
    .lang .link { color: var(--pp-text-dim); }
    .lang .link.on { color: var(--pp-accent-light); font-weight: 600; text-decoration: underline; }
    .pp-btn { height: 26px; margin-top: 4px; }
  `],
})
export class LoginComponent implements OnInit {
  readonly bridge = inject(DesktopBridge);
  readonly i18n = inject(I18nService);
  private readonly auth = inject(PpAuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly langs = LANGS;
  login = '';
  password = '';
  serverUrl = '';
  readonly busy = signal(false);
  /** A dictionary key, translated in the template so the message follows a language switch. */
  readonly error = signal<TranslationKey | ''>('');
  readonly errorParams = signal<Record<string, string>>({});
  readonly serverError = signal('');
  readonly notice = signal<'login.idle' | 'login.expired' | ''>('');
  readonly needsServer = signal(false);

  async ngOnInit(): Promise<void> {
    const info = await this.bridge.load();
    this.needsServer.set(this.bridge.isDesktop && !info.serverUrl);
    const reason = this.route.snapshot.queryParamMap.get('reason');
    if (reason === 'idle') this.notice.set('login.idle');
    else if (reason === 'expired') this.notice.set('login.expired');
    if (this.auth.isLoggedIn()) void this.router.navigate(['/worklist']);
  }

  submit(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.auth.login(this.login.trim(), this.password).subscribe({
      next: () => {
        this.password = '';
        this.busy.set(false);
        void this.router.navigate(['/worklist']);
      },
      error: (e: HttpErrorResponse) => {
        this.password = '';
        this.busy.set(false);
        const server = this.bridge.info()?.serverUrl;
        this.errorParams.set(server ? { server } : {});
        this.error.set(e.status === 401 || e.status === 403 ? 'login.badCredentials'
          : e.status === 0 || e.status >= 502 ? (server ? 'login.unreachableAt' : 'login.unreachable')
          : e.status === 429 ? 'login.tooMany'
          : 'login.failed');
      },
    });
  }

  async saveServer(): Promise<void> {
    this.busy.set(true);
    this.serverError.set('');
    const res = await this.bridge.setServerUrl(this.serverUrl.trim());
    this.busy.set(false);
    if (res.ok) {
      this.serverError.set('');
      await this.bridge.load();
      this.needsServer.set(false);
    } else {
      // The desktop shell's own message (already user-facing); shown as is.
      this.serverError.set(res.error);
    }
  }

  changeServer(): void {
    this.serverUrl = this.bridge.info()?.serverUrl ?? '';
    this.needsServer.set(true);
  }
}
