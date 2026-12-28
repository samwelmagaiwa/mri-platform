import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { HttpClient, provideHttpClient, withXhr } from '@angular/common/http';
import { Router } from '@angular/router';
import { AuthService, AuthResponse } from './auth.service';
import { TokenService } from './token.service';

const MOCK_AUTH_RESPONSE: AuthResponse = {
  accessToken: 'at',
  refreshToken: 'rt',
  tokenType: 'Bearer',
  expiresIn: 1800,
  username: 'radiologist',
  roles: ['RADIOLOGIST'],
  mustChangePassword: false,
};

describe('AuthService', () => {
  let svc: AuthService;
  let http: HttpTestingController;
  let router: jasmine.SpyObj<Router>;
  let tokenSvc: jasmine.SpyObj<TokenService>;

  beforeEach(() => {
    router = jasmine.createSpyObj('Router', ['navigate', 'navigateByUrl', 'createUrlTree']);
    tokenSvc = jasmine.createSpyObj('TokenService', [
      'storeTokens', 'storeUser', 'getStoredUser', 'getAccessToken',
      'getRefreshToken', 'clearTokens', 'hasTokens',
    ]);
    tokenSvc.hasTokens.and.returnValue(false);
    tokenSvc.getStoredUser.and.returnValue(null);

    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        AuthService,
        { provide: Router, useValue: router },
        { provide: TokenService, useValue: tokenSvc },
      ],
    });

    svc = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('starts unauthenticated when no tokens in storage', () => {
    expect(svc.isLoggedIn()).toBeFalse();
    expect(svc.currentUser()).toBeNull();
  });

  it('restores session on construction when tokens exist', () => {
    tokenSvc.hasTokens.and.returnValue(true);
    tokenSvc.getStoredUser.and.returnValue({ username: 'rad1', roles: ['RADIOLOGIST'] });
    // Recreate service to trigger constructor with tokens
    const freshSvc = new AuthService(
      TestBed.inject(HttpClient),
      tokenSvc,
      router,
    );
    expect(freshSvc.isLoggedIn()).toBeTrue();
    expect(freshSvc.currentUser()?.username).toBe('rad1');
  });

  it('login posts credentials and sets session', () => {
    svc.login({ login: 'radiologist', password: 'pass' }).subscribe();
    const req = http.expectOne('/api/v1/auth/login');
    expect(req.request.method).toBe('POST');
    req.flush(MOCK_AUTH_RESPONSE);
    expect(tokenSvc.storeTokens).toHaveBeenCalledWith('at', 'rt');
    expect(svc.isLoggedIn()).toBeTrue();
    expect(svc.currentUser()?.username).toBe('radiologist');
    expect(router.navigate).toHaveBeenCalledWith(['/worklist']);
  });

  it('login returns to the page the user was heading for when it is inside the app', () => {
    svc.login({ login: 'u', password: 'p' }, '/share/abc_DEF-123').subscribe();
    http.expectOne('/api/v1/auth/login').flush(MOCK_AUTH_RESPONSE);
    expect(router.navigateByUrl).toHaveBeenCalledWith('/share/abc_DEF-123');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('login ignores a return address that points outside the app', () => {
    for (const evil of ['https://evil.example/x', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) {
      router.navigate.calls.reset();
      router.navigateByUrl.calls.reset();
      svc.login({ login: 'u', password: 'p' }, evil).subscribe();
      http.expectOne('/api/v1/auth/login').flush(MOCK_AUTH_RESPONSE);
      expect(router.navigateByUrl).not.toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/worklist']);
    }
  });

  it('login redirects to /change-password when mustChangePassword', () => {
    svc.login({ login: 'u', password: 'p' }).subscribe();
    http.expectOne('/api/v1/auth/login').flush({
      ...MOCK_AUTH_RESPONSE,
      mustChangePassword: true,
    });
    expect(router.navigate).toHaveBeenCalledWith(['/change-password']);
    expect(svc.mustChangePassword()).toBeTrue();
  });

  it('changing the password ends the session, so the user signs in with the new one', () => {
    tokenSvc.getRefreshToken.and.returnValue('rt');
    svc['handleAuthSuccess']({ ...MOCK_AUTH_RESPONSE, mustChangePassword: true });
    svc.changePassword({ currentPassword: 'a', newPassword: 'b' }).subscribe();
    http.expectOne('/api/v1/auth/change-password').flush(null, { status: 204, statusText: 'No Content' });

    expect(tokenSvc.clearTokens).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
    http.expectOne('/api/v1/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
  });

  it('logout clears tokens and signals then navigates to /login', () => {
    // Seed a logged-in state
    tokenSvc.getRefreshToken.and.returnValue('rt');
    svc['handleAuthSuccess'](MOCK_AUTH_RESPONSE);
    svc.logout();
    expect(tokenSvc.clearTokens).toHaveBeenCalled();
    expect(svc.isLoggedIn()).toBeFalse();
    expect(svc.currentUser()).toBeNull();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
    // Fire-and-forget revoke request
    const req = http.expectOne('/api/v1/auth/logout');
    expect(req.request.method).toBe('POST');
    req.flush(null, { status: 204, statusText: 'No Content' });
  });

  it('logout skips revoke call when no refresh token', () => {
    tokenSvc.getRefreshToken.and.returnValue(null);
    svc.logout();
    expect(http.match('/api/v1/auth/logout').length).toBe(0);
  });

  it('isAdmin is true for ADMIN role', () => {
    svc['currentUser'].set({ username: 'admin', roles: ['ADMIN'] });
    expect(svc.isAdmin()).toBeTrue();
  });

  it('isAdmin is false for RADIOLOGIST role', () => {
    svc['currentUser'].set({ username: 'rad', roles: ['RADIOLOGIST'] });
    expect(svc.isAdmin()).toBeFalse();
  });

  it('canReviewAi is true for RADIOLOGIST', () => {
    svc['currentUser'].set({ username: 'rad', roles: ['RADIOLOGIST'] });
    expect(svc.canReviewAi()).toBeTrue();
  });

  it('canUseSlicer is true for ADMIN and RADIOLOGIST only', () => {
    for (const role of ['ADMIN', 'RADIOLOGIST']) {
      svc['currentUser'].set({ username: 'u', roles: [role] });
      expect(svc.canUseSlicer()).withContext(role).toBeTrue();
    }
    for (const role of ['TECHNICIAN', 'CLINICIAN', 'RADIOLOGY_HOD']) {
      svc['currentUser'].set({ username: 'u', roles: [role] });
      expect(svc.canUseSlicer()).withContext(role).toBeFalse();
    }
  });

  it('refresh returns shared observable and sets new tokens', () => {
    tokenSvc.getRefreshToken.and.returnValue('old-rt');
    let result1!: AuthResponse;
    let result2!: AuthResponse;
    svc.refresh().subscribe(r => (result1 = r));
    svc.refresh().subscribe(r => (result2 = r));
    // Only one HTTP call should be made
    const reqs = http.match('/api/v1/auth/refresh');
    expect(reqs.length).toBe(1);
    reqs[0].flush({ ...MOCK_AUTH_RESPONSE, accessToken: 'new-at' });
    expect(result1.accessToken).toBe('new-at');
    expect(result2.accessToken).toBe('new-at');
  });
});
