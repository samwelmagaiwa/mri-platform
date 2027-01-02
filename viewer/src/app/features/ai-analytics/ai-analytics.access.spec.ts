import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { CanActivateFn, provideRouter } from '@angular/router';
import { routes } from '../../app.routes';
import { AuthService } from '../../core/auth/auth.service';
import { FeaturePermission } from '../../core/services/permissions.service';
import { ShellComponent } from '../../shared/components/shell/shell.component';

/**
 * The AI Analytics menu item and its route must admit the same roles as the API
 * (see AnalyticsAccessTest.java), or a user is offered a page that then turns them away.
 */
describe('AI analytics access', () => {
  const ALLOWED = [['ADMIN'], ['RADIOLOGY_HOD'], ['RADIOLOGIST', 'RADIOLOGY_HOD']];
  const REFUSED = [['RADIOLOGIST'], ['TECHNICIAN'], ['CLINICIAN'], []];

  function signIn(roles: string[]): void {
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { currentUser: signal({ username: 'someone', roles }), canUseSlicer: signal(false) },
        },
      ],
    });
  }

  /** Builds the shell and answers its permission request the way the API does for this user. */
  function menuRoutes(roles: string[]): string[] {
    const shell = TestBed.runInInjectionContext(() => new ShellComponent());
    const request = TestBed.inject(HttpTestingController).expectOne('/api/v1/admin/feature-permissions');
    if (roles.includes('ADMIN')) {
      const seeded: FeaturePermission[] = [{ featureKey: 'ai_analytics', role: 'ADMIN', allowed: true }];
      request.flush(seeded);
    } else {
      // Only admins may read the permission matrix; everyone else keeps the built-in defaults.
      request.flush({}, { status: 403, statusText: 'Forbidden' });
    }
    return shell.navItems().map((item) => item.route);
  }

  function routeAdmits(): boolean {
    const children = routes.find((r) => r.path === '' && r.children)?.children ?? [];
    const guard = children.find((r) => r.path === 'ai-analytics')?.canActivate?.[0] as CanActivateFn;
    return TestBed.runInInjectionContext(() => guard({} as never, {} as never)) === true;
  }

  for (const roles of ALLOWED) {
    it(`offers the page and opens it for ${roles.join(' + ')}`, () => {
      signIn(roles);
      expect(menuRoutes(roles)).toContain('/ai-analytics');
      expect(routeAdmits()).toBeTrue();
    });
  }

  for (const roles of REFUSED) {
    it(`neither offers nor opens the page for ${roles.join(' + ') || 'an account with no role'}`, () => {
      signIn(roles);
      expect(menuRoutes(roles)).not.toContain('/ai-analytics');
      expect(routeAdmits()).toBeFalse();
    });
  }
});
