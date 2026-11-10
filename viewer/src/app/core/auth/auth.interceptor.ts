import {
  HttpInterceptorFn,
  HttpRequest,
  HttpHandlerFn,
  HttpErrorResponse,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { TokenService } from './token.service';
import { AuthService } from './auth.service';

export const authInterceptor: HttpInterceptorFn = (
  req: HttpRequest<unknown>,
  next: HttpHandlerFn,
) => {
  const tokenService = inject(TokenService);
  const authService = inject(AuthService);

  // Skip auth header only for login and refresh to avoid circular loops
  const url = req.url;
  if (url.endsWith('/api/v1/auth/login') || url.endsWith('/api/v1/auth/refresh')) {
    return next(req);
  }

  const token = tokenService.getAccessToken();
  const authReq = token ? addBearerToken(req, token) : req;

  return next(authReq).pipe(
    catchError((error: HttpErrorResponse) => {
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
  );
};

function addBearerToken(req: HttpRequest<unknown>, token: string): HttpRequest<unknown> {
  return req.clone({ setHeaders: { Authorization: `Bearer ${token}` } });
}
