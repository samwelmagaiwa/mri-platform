import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { DesktopBridge } from '../core/desktop-bridge.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { TitlebarComponent } from '../ui/titlebar.component';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'pp-login',
  standalone: true,
  imports: [FormsModule, TitlebarComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-titlebar title="MNH PACS – Sign in" />
    <div class="page">
      @if (needsServer()) {
        <form class="card" (ngSubmit)="saveServer()" autocomplete="off">
          <h1><pp-icon name="settings" /> PACS server</h1>
          <p class="hint">Enter the address of the hospital PACS server, for example <code>http://pacs.mloganzila.or.tz</code>.</p>
          <label>Server address
            <input class="pp-input" name="server" [(ngModel)]="serverUrl" placeholder="http://pacs.hospital.local" required autofocus />
          </label>
          @if (error()) { <div class="error" role="alert">{{ error() }}</div> }
          <button class="pp-btn primary" type="submit" [disabled]="busy()">Save</button>
        </form>
      } @else {
        <form class="card" (ngSubmit)="submit()" autocomplete="off">
          <h1><pp-icon name="lock" /> Sign in</h1>
          @if (notice()) { <div class="notice" role="status">{{ notice() }}</div> }
          <label>User name
            <input class="pp-input" name="login" [(ngModel)]="login" autocomplete="username" required autofocus />
          </label>
          <label>Password
            <input class="pp-input" name="password" type="password" [(ngModel)]="password" autocomplete="current-password" required />
          </label>
          @if (error()) { <div class="error" role="alert">{{ error() }}</div> }
          @if (busy()) { <div class="hint" role="status">Contacting {{ bridge.info()?.serverUrl ?? 'the server' }}…</div> }
          <button class="pp-btn primary" type="submit" [disabled]="busy() || !login || !password">{{ busy() ? 'Signing in…' : 'Sign in' }}</button>
          @if (bridge.isDesktop) {
            <button class="link" type="button" (click)="changeServer()">Server: {{ bridge.info()?.serverUrl }} (change)</button>
          }
        </form>
      }
    </div>`,
  styles: [`
    :host { display: flex; flex-direction: column; height: 100%; }
    .page { flex: 1; display: flex; align-items: center; justify-content: center; background: var(--pp-bg-panel); }
    .card { width: 340px; background: #3c3d41; border: 1px solid #000; box-shadow: 0 8px 30px rgba(0,0,0,.6); padding: 18px 22px 20px; display: flex; flex-direction: column; gap: 10px; }
    h1 { font-size: 15px; font-weight: 600; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
    label { display: flex; flex-direction: column; gap: 3px; color: var(--pp-text-dim); }
    .pp-input { height: 26px; }
    .error { color: #ff8e8a; }
    .notice { color: var(--pp-warn); }
    .hint { margin: 0; color: var(--pp-text-dim); line-height: 1.4; }
    code { color: var(--pp-accent-light); }
    .link { background: none; border: 0; color: var(--pp-accent-light); text-align: left; padding: 0; font-size: 11px; }
    .pp-btn { height: 26px; margin-top: 4px; }
  `],
})
export class LoginComponent implements OnInit {
  readonly bridge = inject(DesktopBridge);
  private readonly auth = inject(PpAuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  login = '';
  password = '';
  serverUrl = '';
  readonly busy = signal(false);
  readonly error = signal('');
  readonly notice = signal('');
  readonly needsServer = signal(false);

  async ngOnInit(): Promise<void> {
    const info = await this.bridge.load();
    this.needsServer.set(this.bridge.isDesktop && !info.serverUrl);
    const reason = this.route.snapshot.queryParamMap.get('reason');
    if (reason === 'idle') this.notice.set('You were signed out after a period of inactivity.');
    else if (reason === 'expired') this.notice.set('Your session expired. Please sign in again.');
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
        this.error.set(e.status === 401 || e.status === 403 ? 'Wrong user name or password.'
          : e.status === 0 || e.status >= 502 ? `The PACS server cannot be reached${this.bridge.info()?.serverUrl ? ` (${this.bridge.info()?.serverUrl})` : ''}. Check the server address below.`
          : e.status === 429 ? 'Too many attempts. Wait a moment and try again.'
          : 'Sign in failed.');
      },
    });
  }

  async saveServer(): Promise<void> {
    this.busy.set(true);
    const res = await this.bridge.setServerUrl(this.serverUrl.trim());
    this.busy.set(false);
    if (res.ok) {
      this.error.set('');
      await this.bridge.load();
      this.needsServer.set(false);
    } else {
      this.error.set(res.error);
    }
  }

  changeServer(): void {
    this.serverUrl = this.bridge.info()?.serverUrl ?? '';
    this.needsServer.set(true);
  }
}
