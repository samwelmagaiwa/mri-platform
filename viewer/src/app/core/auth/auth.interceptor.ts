import {
  HttpInterceptorFn,
  HttpRequest,
  HttpHandlerFn,
  HttpErrorResponse,
  HttpEvent,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, tap, throwError } from 'rxjs';
import { TokenService } from './token.service';
import { AuthService } from './auth.service';

/** Refresh this long before the access token actually expires. */
const EXPIRY_SKEW_SECONDS = 30;

export const authInterceptor: HttpInterceptorFn = (
  req: HttpRequest<unknown>,
  next: HttpHandlerFn,
) => {
  const tokenService = inject(TokenService);
  const authService = inject(AuthService);
  const router = inject(Router);

  // The server lets an account that still has to change its password do nothing else; take the user there. This
  // also covers a reloaded page, which no longer remembers the flag from sign-in.
  const toPasswordScreen = tap<HttpEvent<unknown>>({
    error: (error: HttpErrorResponse) => {
      if (error.status === 403 && error.error?.code === 'PASSWORD_CHANGE_REQUIRED') {
        router.navigate(['/change-password']);
      }
    },
  });

  // Skip auth header only for login and refresh to avoid circular loops
  const url = req.url;
  if (url.endsWith('/api/v1/auth/login') || url.endsWith('/api/v1/auth/refresh')) {
    return next(req);
  }

  const token = tokenService.getAccessToken();

  // Proactive refresh: if the access token is (about to be) expired, refresh first
  // instead of sending a request we know will come back 401. Parallel requests share
  // the same refresh (see AuthService.refresh).
  if (token && isExpiring(token) && tokenService.getRefreshToken()) {
    return authService.refresh().pipe(
      catchError((err) => {
        authService.logout();
        return throwError(() => err);
      }),
      switchMap((res) => next(addBearerToken(req, res.accessToken))),
      toPasswordScreen,
    );
  }

  const authReq = token ? addBearerToken(req, token) : req;

  return next(authReq).pipe(
    catchError((error: HttpErrorResponse) => {
      // Fallback: server rejected the token anyway (e.g. clock skew, revoked) → refresh once and retry.
      if (error.status === 401 && tokenService.getRefreshToken()) {
        return authService.refresh().pipe(
          switchMap((res) => {
            return next(addBearerToken(req, res.accessToken));
          }),
          catchError(() => {
            authService.logout();
            return throwError(() => error);
          }),
        );
      }
      if (error.status === 401) {
        authService.logout();
      }
      return throwError(() => error);
    }),
    toPasswordScreen,
  );
};

function addBearerToken(req: HttpRequest<unknown>, token: string): HttpRequest<unknown> {
  return req.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}

/** True if the JWT's `exp` claim is within EXPIRY_SKEW_SECONDS of now (or already past). */
function isExpiring(jwt: string): boolean {
  try {
    const payload = jwt.split('.')[1];
    if (!payload) return false;
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const exp = (JSON.parse(json) as { exp?: number }).exp;
    if (typeof exp !== 'number') return false;
    return exp * 1000 - Date.now() < EXPIRY_SKEW_SECONDS * 1000;
  } catch {
    // Not a readable JWT — let the server decide.
    return false;
  }
}
