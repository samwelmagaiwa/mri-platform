import { Injectable, computed, inject, isDevMode, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, finalize, shareReplay, tap, throwError } from 'rxjs';
import { DesktopBridge } from '../desktop-bridge.service';

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  username: string;
  roles: string[];
  mustChangePassword: boolean;
}

export interface SessionUser {
  username: string;
  roles: string[];
  /** The server allows nothing else until the password has been replaced. */
  mustChangePassword?: boolean;
}

const USER_KEY = 'pp.user';

/**
 * Session state for the desktop client.
 *
 * Inside Electron the main process owns the tokens (it adds the bearer header and refreshes
 * transparently), so the renderer never sees them: login responses arrive with empty token
 * fields. In a plain browser (development) the tokens are kept in memory only, never in storage.
 * Only the username and roles (not secret) are stored so a second window knows who is signed in.
 */
@Injectable({ providedIn: 'root' })
export class PpAuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly bridge = inject(DesktopBridge);

  private accessToken: string | null = null;
  private refreshToken: string | null = null;
  /** `ng serve` only: keep the tokens in sessionStorage so a reload does not force a new sign-in. Never in production builds. */
  private readonly devPersist = isDevMode() && !window.desktop;
  private refreshInFlight$: Observable<AuthResponse> | null = null;

  readonly user = signal<SessionUser | null>(this.readStoredUser());
  readonly isLoggedIn = computed(() => this.user() !== null);

  constructor() {
    // Sign-out in any window signs out all of them.
    window.addEventListener('storage', (e) => {
      if (e.key !== USER_KEY) return;
      const next = this.readStoredUser();
      this.user.set(next);
      if (!next) this.router.navigate(['/login']);
    });
    if (this.devPersist) {
      this.accessToken = sessionStorage.getItem('pp.dev.at');
      this.refreshToken = sessionStorage.getItem('pp.dev.rt');
    }
    this.bridge.onSessionExpired(() => this.endSession('expired'));
  }

  /** The in-memory token (browser development only); null inside Electron. */
  getAccessToken(): string | null {
    return this.accessToken;
  }

  hasRole(...roles: string[]): boolean {
    const mine = this.user()?.roles ?? [];
    return roles.some((r) => mine.includes(r) || mine.includes('ROLE_' + r));
  }

  login(login: string, password: string): Observable<AuthResponse> {
    return this.http.post<AuthResponse>('/api/v1/auth/login', { login, password }).pipe(tap((res) => this.accept(res)));
  }

  refresh(): Observable<AuthResponse> {
    if (!this.refreshToken) return throwError(() => new Error('No refresh token'));
    this.refreshInFlight$ ??= this.http
      .post<AuthResponse>('/api/v1/auth/refresh', { refreshToken: this.refreshToken })
      .pipe(
        tap((res) => this.accept(res)),
        finalize(() => (this.refreshInFlight$ = null)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    return this.refreshInFlight$;
  }

  /** The server ends every session on a password change, so this signs out: the user returns with the new one. */
  changePassword(currentPassword: string, newPassword: string): Observable<void> {
    return this.http
      .post<void>('/api/v1/auth/change-password', { currentPassword, newPassword })
      .pipe(tap(() => this.logout('password-changed')));
  }

  /** The server said this account must change its password first (e.g. the flag was set after sign-in). */
  requirePasswordChange(): void {
    const user = this.user();
    if (user) this.remember({ ...user, mustChangePassword: true });
    void this.router.navigate(['/change-password']);
  }

  logout(reason: 'signed-out' | 'idle' | 'password-changed' = 'signed-out'): void {
    const refreshToken = this.refreshToken ?? '';
    // Best effort: revoke server side. Inside Electron the main process substitutes the real token.
    this.http.post('/api/v1/auth/logout', { refreshToken }).subscribe({ error: () => undefined });
    this.endSession(reason);
  }

  /** Clears local state and returns to the login screen. */
  endSession(reason: 'signed-out' | 'expired' | 'idle' | 'password-changed'): void {
    this.accessToken = null;
    this.refreshToken = null;
    if (this.devPersist) { sessionStorage.removeItem('pp.dev.at'); sessionStorage.removeItem('pp.dev.rt'); }
    this.user.set(null);
    try { localStorage.removeItem(USER_KEY); } catch { /* storage unavailable */ }
    void this.router.navigate(['/login'], { queryParams: reason === 'signed-out' ? {} : { reason } });
  }

  private accept(res: AuthResponse): void {
    this.accessToken = res.accessToken || null;
    this.refreshToken = res.refreshToken || null;
    if (this.devPersist) {
      sessionStorage.setItem('pp.dev.at', this.accessToken ?? '');
      sessionStorage.setItem('pp.dev.rt', this.refreshToken ?? '');
    }
    this.remember({ username: res.username, roles: res.roles, mustChangePassword: res.mustChangePassword === true });
  }

  private remember(user: SessionUser): void {
    this.user.set(user);
    try { localStorage.setItem(USER_KEY, JSON.stringify(user)); } catch { /* storage unavailable */ }
  }

  private readStoredUser(): SessionUser | null {
    try {
      const raw = localStorage.getItem(USER_KEY);
      const parsed = raw ? (JSON.parse(raw) as SessionUser) : null;
      return parsed && typeof parsed.username === 'string' && Array.isArray(parsed.roles) ? parsed : null;
    } catch {
      return null;
    }
  }
}
