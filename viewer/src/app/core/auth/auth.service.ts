import { Injectable, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap, catchError, throwError, finalize, shareReplay } from 'rxjs';
import { Router } from '@angular/router';
import { TokenService } from './token.service';
import { safeReturnUrl } from './return-url';

export interface LoginRequest {
  login: string;
  password: string;
}

export interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  username: string;
  roles: string[];
  mustChangePassword: boolean;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly apiBase = '/api/v1/auth';

  readonly isLoggedIn = signal(false);
  readonly currentUser = signal<{ username: string; roles: string[] } | null>(null);
  readonly mustChangePassword = signal(false);

  /** In-flight refresh, shared so parallel 401s / expiring requests trigger only ONE refresh call. */
  private refreshInFlight$: Observable<AuthResponse> | null = null;

  readonly isAdmin = computed(() => {
    const roles = this.currentUser()?.roles ?? [];
    return roles.includes('ROLE_ADMIN') || roles.includes('ADMIN');
  });

  /** May accept or reject AI findings (API: RegionReviewController). */
  readonly canReviewAi = computed(() => {
    const roles = this.currentUser()?.roles ?? [];
    return ['ADMIN', 'RADIOLOGIST'].some(r => roles.includes(r) || roles.includes('ROLE_' + r));
  });

  /** May download a study's identifiable DICOM images (API: StudyDownloadController). */
  readonly canDownloadDicom = computed(() => {
    const roles = this.currentUser()?.roles ?? [];
    return ['ADMIN', 'RADIOLOGIST', 'TECHNICIAN'].some(r => roles.includes(r) || roles.includes('ROLE_' + r));
  });

  /** May open studies in 3D Slicer (see DicomWebTokenService.ALLOWED_ROLES in the API). */
  readonly canUseSlicer = computed(() => {
    const roles = this.currentUser()?.roles ?? [];
    return ['ADMIN', 'RADIOLOGIST', 'ML_ENGINEER'].some(r => roles.includes(r) || roles.includes('ROLE_' + r));
  });

  constructor(
    private http: HttpClient,
    private tokenService: TokenService,
    private router: Router,
  ) {
    // Restore session on page refresh
    if (this.tokenService.hasTokens()) {
      this.isLoggedIn.set(true);
      const user = this.tokenService.getStoredUser();
      if (user) {
        this.currentUser.set(user);
      }
    }
  }

  /** @param returnUrl where to go afterwards instead of the worklist; re-checked here, whoever supplied it. */
  login(credentials: LoginRequest, returnUrl?: string | null): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.apiBase}/login`, credentials).pipe(
      tap((res) => {
        this.handleAuthSuccess(res);
        if (res.mustChangePassword) {
          this.router.navigate(['/change-password']);
        } else {
          const target = safeReturnUrl(returnUrl);
          if (target) this.router.navigateByUrl(target);
          else this.router.navigate(['/worklist']);
        }
      }),
      catchError((err) => throwError(() => err)),
    );
  }

  refresh(): Observable<AuthResponse> {
    if (this.refreshInFlight$) {
      return this.refreshInFlight$;
    }
    const refreshToken = this.tokenService.getRefreshToken();
    if (!refreshToken) {
      this.logout();
      return throwError(() => new Error('No refresh token'));
    }
    this.refreshInFlight$ = this.http
      .post<AuthResponse>(`${this.apiBase}/refresh`, { refreshToken })
      .pipe(
        tap((res) => this.handleAuthSuccess(res)),
        finalize(() => (this.refreshInFlight$ = null)),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    return this.refreshInFlight$;
  }

  changePassword(request: ChangePasswordRequest): Observable<void> {
    return this.http
      .post<void>(`${this.apiBase}/change-password`, request)
      .pipe(
        tap(() => {
          this.mustChangePassword.set(false);
          this.router.navigate(['/worklist']);
        }),
      );
  }

  logout(): void {
    const refreshToken = this.tokenService.getRefreshToken();
    this.tokenService.clearTokens();
    this.isLoggedIn.set(false);
    this.currentUser.set(null);
    this.mustChangePassword.set(false);
    this.router.navigate(['/login']);
    // Best-effort: revoke the refresh token server-side. Fire-and-forget — if the
    // request fails (network down, already expired) the token was going to expire
    // anyway; the local session is already cleared above.
    if (refreshToken) {
      this.http.post(`${this.apiBase}/logout`, { refreshToken }).subscribe({ error: () => {} });
    }
  }

  storeTokenForViewer(): void {
    const token = this.tokenService.getAccessToken();
    if (token) {
      try {
        localStorage.setItem('mri_viewer_token', token);
      } catch {}
      // Also set a cookie so the OHIF iframe can read the token when it is served
      // from a different port (e.g. Nginx:80) than the Angular dev server (4200).
      // Cookies are domain-scoped (not port-scoped), so both origins share them.
      try {
        document.cookie = `mri_viewer_token=${token}; path=/; samesite=lax`;
      } catch {}
    }
  }

  clearViewerToken(): void {
    try {
      localStorage.removeItem('mri_viewer_token');
    } catch {}
    try {
      document.cookie = 'mri_viewer_token=; path=/; max-age=0';
    } catch {}
  }

  private handleAuthSuccess(res: AuthResponse): void {
    this.tokenService.storeTokens(res.accessToken, res.refreshToken);
    const user = { username: res.username, roles: res.roles };
    this.tokenService.storeUser(user);
    this.isLoggedIn.set(true);
    this.currentUser.set(user);
    this.mustChangePassword.set(res.mustChangePassword ?? false);
    // Keep the OHIF viewer cookie in sync after every login/token refresh
    this.storeTokenForViewer();
  }
}
