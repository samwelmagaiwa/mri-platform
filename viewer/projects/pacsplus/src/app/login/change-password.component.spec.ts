import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, UrlTree, provideRouter } from '@angular/router';
import { ppAuthGuard, ppSignedInGuard } from '../core/auth/pp-auth.guard';
import { ppAuthInterceptor } from '../core/auth/pp-auth.interceptor';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { ChangePasswordComponent } from './change-password.component';

describe('change password (desktop)', () => {
  let http: HttpTestingController;
  let auth: PpAuthService;
  let router: Router;

  beforeEach(() => {
    localStorage.setItem('pp.lang', 'en');
    localStorage.removeItem('pp.user');
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(withXhr(), withInterceptors([ppAuthInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(PpAuthService);
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
  });

  afterEach(() => {
    localStorage.removeItem('pp.lang');
    localStorage.removeItem('pp.user');
    sessionStorage.clear();
  });

  function signIn(mustChangePassword: boolean): void {
    auth.login('someone', 'x').subscribe();
    http.expectOne('/api/v1/auth/login').flush({
      accessToken: 'a', refreshToken: 'r', tokenType: 'Bearer', expiresIn: 1800,
      username: 'someone', roles: ['ADMIN'], mustChangePassword,
    });
  }

  const guard = (g: typeof ppAuthGuard) => TestBed.runInInjectionContext(() => g({} as never, {} as never));
  const target = (result: unknown) => router.serializeUrl(result as UrlTree);

  it('keeps a user who owes a password change away from the rest of the app', () => {
    signIn(true);
    expect(target(guard(ppAuthGuard))).toBe('/change-password');
    expect(guard(ppSignedInGuard)).toBeTrue();
  });

  it('lets everyone else through', () => {
    signIn(false);
    expect(guard(ppAuthGuard)).toBeTrue();
  });

  it('follows the server when it refuses until the password is changed', () => {
    signIn(false);
    TestBed.inject(HttpClient).get('/api/v1/studies').subscribe({ error: () => undefined });
    http.expectOne('/api/v1/studies')
      .flush({ code: 'PASSWORD_CHANGE_REQUIRED' }, { status: 403, statusText: 'Forbidden' });

    expect(router.navigate).toHaveBeenCalledWith(['/change-password']);
    expect(auth.user()?.mustChangePassword).toBeTrue();
  });

  function form(current: string, next: string, confirm: string) {
    const fixture = TestBed.createComponent(ChangePasswordComponent);
    Object.assign(fixture.componentInstance, { current, next, confirm });
    fixture.componentInstance.submit();
    fixture.detectChanges();
    return fixture;
  }

  it('checks length and repetition before asking the server', () => {
    signIn(true);
    expect(form('old', 'short', 'short').nativeElement.textContent).toContain('at least 12 characters');
    expect(form('old', 'long enough password', 'something else 123').nativeElement.textContent).toContain('do not match');
    http.expectNone('/api/v1/auth/change-password');
  });

  it('shows why the server refused and stays signed in', () => {
    signIn(true);
    const fixture = form('wrong', 'long enough password', 'long enough password');
    http.expectOne('/api/v1/auth/change-password')
      .flush({ status: 400, error: 'Current password is incorrect' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Current password is incorrect');
    expect(auth.isLoggedIn()).toBeTrue();
  });

  it('signs out after the change, so the new password is used next', () => {
    signIn(true);
    const fixture = form('old', 'long enough password', 'long enough password');
    const change = http.expectOne('/api/v1/auth/change-password');
    expect(change.request.body).toEqual({ currentPassword: 'old', newPassword: 'long enough password' });
    change.flush(null, { status: 204, statusText: 'No Content' });
    http.expectOne('/api/v1/auth/logout').flush(null, { status: 204, statusText: 'No Content' });

    expect(auth.isLoggedIn()).toBeFalse();
    expect(router.navigate).toHaveBeenCalledWith(['/login'], { queryParams: { reason: 'password-changed' } });
    expect(fixture.componentInstance.next).toBe('');
  });
});
