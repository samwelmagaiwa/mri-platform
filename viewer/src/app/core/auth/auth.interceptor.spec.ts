import { TestBed } from '@angular/core/testing';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import {
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptors,
  withXhr
} from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { AuthService, AuthResponse } from './auth.service';
import { TokenService } from './token.service';
import { authInterceptor } from './auth.interceptor';
import { Router } from '@angular/router';

/** Build a minimal JWT whose exp is `secondsFromNow` in the future (or past). */
function makeJwt(secondsFromNow: number): string {
  const payload = { exp: Math.floor(Date.now() / 1000) + secondsFromNow };
  const encoded = btoa(JSON.stringify(payload))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
  return `header.${encoded}.sig`;
}

const REFRESH_RESPONSE: AuthResponse = {
  accessToken: 'new-access',
  refreshToken: 'new-refresh',
  tokenType: 'Bearer',
  expiresIn: 1800,
  username: 'u',
  roles: ['RADIOLOGIST'],
  mustChangePassword: false,
};

describe('authInterceptor', () => {
  let httpClient: HttpClient;
  let httpCtrl: HttpTestingController;
  let tokenSvc: jasmine.SpyObj<TokenService>;
  let authSvc: jasmine.SpyObj<AuthService>;
  let router: jasmine.SpyObj<Router>;

  beforeEach(() => {
    tokenSvc = jasmine.createSpyObj('TokenService', [
      'getAccessToken', 'getRefreshToken', 'storeTokens', 'storeUser',
      'clearTokens', 'hasTokens',
    ]);
    tokenSvc.hasTokens.and.returnValue(false);

    authSvc = jasmine.createSpyObj('AuthService', ['refresh', 'logout']);
    router = jasmine.createSpyObj('Router', ['navigate']);

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr(), withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: TokenService, useValue: tokenSvc },
        { provide: AuthService, useValue: authSvc },
        { provide: Router, useValue: router },
      ],
    });

    httpClient = TestBed.inject(HttpClient);
    httpCtrl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpCtrl.verify());

  it('passes login requests through without an Authorization header', () => {
    tokenSvc.getAccessToken.and.returnValue('valid-token');
    httpClient.post('/api/v1/auth/login', {}).subscribe();
    const req = httpCtrl.expectOne('/api/v1/auth/login');
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({});
  });

  it('passes refresh requests through without an Authorization header', () => {
    tokenSvc.getAccessToken.and.returnValue('valid-token');
    httpClient.post('/api/v1/auth/refresh', {}).subscribe();
    const req = httpCtrl.expectOne('/api/v1/auth/refresh');
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush({});
  });

  it('attaches Bearer token to regular requests', () => {
    tokenSvc.getAccessToken.and.returnValue(makeJwt(3600));
    tokenSvc.getRefreshToken.and.returnValue(null);
    httpClient.get('/api/v1/studies').subscribe();
    const req = httpCtrl.expectOne('/api/v1/studies');
    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${makeJwt(3600)}`);
    req.flush([]);
  });

  it('sends request without Authorization when no token', () => {
    tokenSvc.getAccessToken.and.returnValue(null);
    tokenSvc.getRefreshToken.and.returnValue(null);
    httpClient.get('/api/v1/studies').subscribe();
    const req = httpCtrl.expectOne('/api/v1/studies');
    expect(req.request.headers.has('Authorization')).toBeFalse();
    req.flush([]);
  });

  it('proactively refreshes when access token is expiring', () => {
    const expiringToken = makeJwt(10); // expires in 10s — within 30s skew
    tokenSvc.getAccessToken.and.returnValue(expiringToken);
    tokenSvc.getRefreshToken.and.returnValue('rt');
    authSvc.refresh.and.returnValue(of(REFRESH_RESPONSE));

    httpClient.get('/api/v1/studies').subscribe();
    expect(authSvc.refresh).toHaveBeenCalled();
    const req = httpCtrl.expectOne('/api/v1/studies');
    expect(req.request.headers.get('Authorization')).toBe('Bearer new-access');
    req.flush([]);
  });

  it('calls logout and retries on 401, then logs out if refresh fails', () => {
    tokenSvc.getAccessToken.and.returnValue(makeJwt(3600));
    tokenSvc.getRefreshToken.and.returnValue('rt');
    authSvc.refresh.and.returnValue(throwError(() => new Error('expired')));

    let err!: HttpErrorResponse;
    httpClient.get('/api/v1/studies').subscribe({ error: (e) => (err = e) });

    const firstReq = httpCtrl.expectOne('/api/v1/studies');
    firstReq.flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

    expect(authSvc.logout).toHaveBeenCalled();
  });

  it('logs out immediately on 401 when no refresh token', () => {
    tokenSvc.getAccessToken.and.returnValue(makeJwt(3600));
    tokenSvc.getRefreshToken.and.returnValue(null);

    httpClient.get('/api/v1/studies').subscribe({ error: () => {} });
    httpCtrl.expectOne('/api/v1/studies').flush('Unauthorized', { status: 401, statusText: 'Unauthorized' });

    expect(authSvc.logout).toHaveBeenCalled();
  });

  it('sends a user who must change their password to that screen', () => {
    tokenSvc.getAccessToken.and.returnValue(makeJwt(600));
    let failed: HttpErrorResponse | undefined;
    httpClient.get('/api/v1/studies').subscribe({ error: (e) => (failed = e) });

    httpCtrl.expectOne('/api/v1/studies')
      .flush({ code: 'PASSWORD_CHANGE_REQUIRED' }, { status: 403, statusText: 'Forbidden' });

    expect(router.navigate).toHaveBeenCalledWith(['/change-password']);
    expect(failed?.status).toBe(403);
    expect(authSvc.logout).not.toHaveBeenCalled();
  });

  it('leaves any other refusal to the caller', () => {
    tokenSvc.getAccessToken.and.returnValue(makeJwt(600));
    httpClient.get('/api/v1/studies').subscribe({ error: () => {} });

    httpCtrl.expectOne('/api/v1/studies').flush({}, { status: 403, statusText: 'Forbidden' });

    expect(router.navigate).not.toHaveBeenCalled();
  });
});
