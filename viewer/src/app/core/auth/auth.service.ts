import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap, catchError, throwError } from 'rxjs';
import { Router } from '@angular/router';
import { TokenService } from './token.service';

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
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly apiBase = '/api/v1/auth';

  readonly isLoggedIn = signal(false);
  readonly currentUser = signal<{ username: string; roles: string[] } | null>(null);

  constructor(
    private http: HttpClient,
    private tokenService: TokenService,
    private router: Router,
  ) {
    // Restore session on page reload if a refresh token exists in sessionStorage
    if (this.tokenService.getRefreshToken()) {
      this.isLoggedIn.set(true);
      // The auth interceptor will refresh the access token on the first API call.
      // We set a placeholder currentUser that the interceptor will replace after a real refresh.
    }
  }

  login(credentials: LoginRequest): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.apiBase}/login`, credentials).pipe(
      tap((res) => this.handleAuthSuccess(res)),
      catchError((err) => {
        // Never propagate raw HTTP error — let components handle the 401 message
        return throwError(() => err);
      }),
    );
  }

  refresh(): Observable<AuthResponse> {
    const refreshToken = this.tokenService.getRefreshToken();
    if (!refreshToken) {
      this.logout();
      return throwError(() => new Error('No refresh token'));
    }
    return this.http
      .post<AuthResponse>(`${this.apiBase}/refresh`, { refreshToken })
      .pipe(tap((res) => this.handleAuthSuccess(res)));
  }

  logout(): void {
    this.tokenService.clearTokens();
    this.isLoggedIn.set(false);
    this.currentUser.set(null);
    this.router.navigate(['/login']);
  }

  private handleAuthSuccess(res: AuthResponse): void {
    this.tokenService.storeTokens(res.accessToken, res.refreshToken);
    this.isLoggedIn.set(true);
    this.currentUser.set({ username: res.username, roles: res.roles });
  }
}
