import { TestBed } from '@angular/core/testing';
import { UrlTree, Router } from '@angular/router';
import { AuthService } from './auth.service';
import { authGuard, roleGuard } from './auth.guard';
import { EnvironmentInjector, runInInjectionContext } from '@angular/core';

function makeRouter(spy = jasmine.createSpyObj<Router>('Router', ['createUrlTree'])): jasmine.SpyObj<Router> {
  spy.createUrlTree.and.callFake((commands: string[]) => ({ commands } as unknown as UrlTree));
  return spy;
}

describe('authGuard', () => {
  let authSvc: jasmine.SpyObj<AuthService>;
  let router: jasmine.SpyObj<Router>;
  let injector: EnvironmentInjector;

  beforeEach(() => {
    authSvc = jasmine.createSpyObj('AuthService', ['isLoggedIn', 'currentUser']);
    router = makeRouter();

    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: authSvc },
        { provide: Router, useValue: router },
      ],
    });
    injector = TestBed.inject(EnvironmentInjector);
  });

  it('allows navigation when logged in', () => {
    authSvc.isLoggedIn.and.returnValue(true);
    const result = runInInjectionContext(injector, () =>
      authGuard({} as never, {} as never),
    );
    expect(result).toBeTrue();
  });

  it('redirects to /login when not logged in', () => {
    authSvc.isLoggedIn.and.returnValue(false);
    const result = runInInjectionContext(injector, () =>
      authGuard({} as never, {} as never),
    ) as UrlTree;
    expect((result as unknown as { commands: string[] }).commands).toEqual(['/login']);
  });
});

describe('roleGuard', () => {
  let authSvc: jasmine.SpyObj<AuthService>;
  let router: jasmine.SpyObj<Router>;
  let injector: EnvironmentInjector;

  beforeEach(() => {
    authSvc = jasmine.createSpyObj('AuthService', ['currentUser']);
    router = makeRouter();

    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: authSvc },
        { provide: Router, useValue: router },
      ],
    });
    injector = TestBed.inject(EnvironmentInjector);
  });

  it('allows when user has the required role', () => {
    authSvc.currentUser.and.returnValue({ username: 'admin', roles: ['ADMIN'] });
    const guard = roleGuard('ADMIN', 'RADIOLOGIST');
    const result = runInInjectionContext(injector, () => guard({} as never, {} as never));
    expect(result).toBeTrue();
  });

  it('redirects to /unauthorized when role does not match', () => {
    authSvc.currentUser.and.returnValue({ username: 'tech', roles: ['TECHNICIAN'] });
    const guard = roleGuard('ADMIN');
    const result = runInInjectionContext(injector, () =>
      guard({} as never, {} as never),
    ) as unknown as { commands: string[] };
    expect(result.commands).toEqual(['/unauthorized']);
  });

  it('redirects to /login when no user', () => {
    authSvc.currentUser.and.returnValue(null);
    const guard = roleGuard('ADMIN');
    const result = runInInjectionContext(injector, () =>
      guard({} as never, {} as never),
    ) as unknown as { commands: string[] };
    expect(result.commands).toEqual(['/login']);
  });
});
