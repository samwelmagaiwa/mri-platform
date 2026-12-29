import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { CanActivateFn, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { ShellComponent } from './shell.component';
import { routes } from '../../../app.routes';
import { AuthService } from '../../../core/auth/auth.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { StudyService } from '../../../core/services/study.service';
import { HisWorklistStateService } from '../../../core/services/his-worklist-state.service';

const NON_ADMIN_ROLES = ['RADIOLOGY_HOD', 'RADIOLOGIST', 'TECHNICIAN', 'CLINICIAN'];

describe('ShellComponent menu', () => {
  /** Signs in as `roles`; unless told otherwise the access matrix grants every feature, the most generous case. */
  function signIn(roles: string[], granted: (feature: string) => boolean = () => true): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { currentUser: signal({ username: 'u', roles }), canUseSlicer: signal(false) } },
        { provide: PermissionsService, useValue: { canAccess: signal(granted), loaded: signal(false), load: () => of([]) } },
        { provide: StudyService, useValue: { getModalityCounts: () => of([]) } },
        { provide: HisWorklistStateService, useValue: { pendingByCode: signal(new Map()) } },
      ],
    });
    TestBed.overrideComponent(ShellComponent, { set: { template: '', imports: [] } });
  }

  function menuFor(roles: string[], granted?: (feature: string) => boolean): string[] {
    signIn(roles, granted);
    return TestBed.createComponent(ShellComponent).componentInstance.navItems().map((item) => item.route);
  }

  /** Pages that turn away someone holding `roles`: asked of the real route guards, not of a copy of them. */
  function refused(roles: string[]): string[] {
    signIn(roles);
    const pages = routes.find((route) => route.children)!.children!;
    return pages
      .filter((page) => (page.canActivate ?? []).some((guard) =>
        TestBed.runInInjectionContext(() => (guard as CanActivateFn)(null!, null!)) !== true))
      .map((page) => `/${page.path}`);
  }

  const adminOnlyPages = () => refused(NON_ADMIN_ROLES);

  it('offers no administration page to anyone but an administrator', () => {
    const adminOnly = adminOnlyPages();
    expect(adminOnly).toContain('/system-settings');

    for (const role of NON_ADMIN_ROLES) {
      expect(menuFor([role]).filter((route) => adminOnly.includes(route))).withContext(role).toEqual([]);
    }
  });

  it('never offers a page that would refuse the role, even when the matrix grants everything', () => {
    for (const role of NON_ADMIN_ROLES) {
      const closed = refused([role]);
      expect(menuFor([role]).filter((route) => closed.includes(route))).withContext(role).toEqual([]);
    }
  });

  it('leaves out a page the matrix does not grant', () => {
    expect(menuFor(['TECHNICIAN'])).toContain('/upload');

    expect(menuFor(['TECHNICIAN'], (feature) => feature !== 'upload_studies')).not.toContain('/upload');
  });

  it('offers an administrator every administration page', () => {
    const adminOnly = adminOnlyPages();

    expect(menuFor(['ADMIN'])).toEqual(jasmine.arrayContaining(adminOnly));
  });
});
