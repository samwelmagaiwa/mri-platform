import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { PpAuthService } from './pp-auth.service';

const AUTH_PATHS = ['/api/v1/auth/login', '/api/v1/auth/refresh', '/api/v1/auth/logout'];

/**
 * Adds the bearer token when the renderer holds one (browser development). Inside Electron it
 * holds none: the main process authenticates API calls, so a 401 here means the session is gone.
 */
export const ppAuthInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(PpAuthService);
  if (AUTH_PATHS.some((p) => req.url.endsWith(p))) return next(req);

  const token = auth.getAccessToken();
  const authed = token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

  return next(authed).pipe(
    catchError((err: HttpErrorResponse) => {
      if (err.status === 403 && err.error?.code === 'PASSWORD_CHANGE_REQUIRED') auth.requirePasswordChange();
      if (err.status !== 401) return throwError(() => err);
      return auth.refresh().pipe(
        switchMap((res) => next(req.clone({ setHeaders: { Authorization: `Bearer ${res.accessToken}` } }))),
        catchError(() => {
          auth.endSession('expired');
          return throwError(() => err);
        }),
      );
    }),
  );
};
