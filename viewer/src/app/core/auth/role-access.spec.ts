import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { CanActivateFn, provideRouter } from '@angular/router';
import { routes } from '../../app.routes';
import { ShellComponent } from '../../shared/components/shell/shell.component';
import { AuthService } from './auth.service';
import { AppRole } from './feature-access';

/**
 * What each role is offered in the menu and which pages open for it, written out so that a change to the access table
 * is seen here. The API is held to the same table by AccessMatrixTest.java.
 */
describe('Role access: menu and pages', () => {
  const A: AppRole = 'ADMIN';
  const R: AppRole = 'RADIOLOGIST';
  const H: AppRole = 'RADIOLOGY_HOD';
  const T: AppRole = 'TECHNICIAN';
  const C: AppRole = 'CLINICIAN';

  const MENU: Record<AppRole, string[]> = {
    ADMIN: [
      '/dashboard', '/monitoring', '/worklist', '/critical-results', '/scanner-worklist', '/intake',
      '/report-templates', '/fhir-orders', '/research-exports', '/models', '/ai-analytics', '/upload', '/peer-reviews',
      '/admin', '/departments', '/dicom-nodes', '/audit', '/system-settings',
    ],
    RADIOLOGIST: [
      '/worklist', '/critical-results', '/scanner-worklist', '/report-templates', '/fhir-orders', '/research-exports',
      '/models', '/peer-reviews',
    ],
    RADIOLOGY_HOD: [
      '/dashboard', '/monitoring', '/worklist', '/critical-results', '/scanner-worklist', '/report-templates',
      '/fhir-orders', '/research-exports', '/models', '/ai-analytics', '/peer-reviews', '/departments', '/audit',
    ],
    TECHNICIAN: ['/worklist', '/scanner-worklist', '/intake', '/fhir-orders', '/upload'],
    CLINICIAN: ['/worklist', '/clinician-portal'],
  };

  /** Every guarded page and the roles that may open it. The worklist and notifications are open to all. */
  const PAGES: Record<string, AppRole[]> = {
    'dashboard': [A, H],
    'monitoring': [A, H],
    'study/:studyId': [A, R, H, T, C],
    'study/:studyId/tags': [A, R, H, T, C],
    'viewer/:studyId': [A, R, H, T, C],
    'report/:studyId': [A, R, H],
    'ai-findings/:studyId': [A, R, H, C],
    'clinician-portal': [A, C],
    'peer-reviews': [A, R, H],
    'critical-results': [A, R, H],
    'scanner-worklist': [A, R, H, T],
    'intake': [A, T],
    'fhir-orders': [A, R, H, T],
    'report-templates': [A, R, H],
    'upload': [A, T],
    'models': [A, R, H],
    'ai-analytics': [A, H],
    'research-exports': [A, R, H],
    'slicer-access': [A, R, H],
    'admin': [A],
    'departments': [A, H],
    'dicom-nodes': [A],
    'audit': [A, H],
    'system-settings': [A],
  };

  const shellPages = () => routes.find((r) => r.path === '' && r.children)?.children ?? [];

  function signIn(roles: AppRole[]): void {
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { currentUser: signal({ username: 'someone', roles }), canUseSlicer: signal(false) },
        },
      ],
    });
  }

  function opens(path: string): boolean {
    const guard = shellPages().find((r) => r.path === path)?.canActivate?.[0] as CanActivateFn;
    return TestBed.runInInjectionContext(() => guard({} as never, {} as never)) === true;
  }

  it('lists every guarded page', () => {
    const guarded = shellPages().filter((r) => r.canActivate?.length).map((r) => r.path ?? '');
    expect(guarded.sort()).toEqual(Object.keys(PAGES).sort());
  });

  for (const role of [A, R, H, T, C]) {
    it(`offers ${role} exactly its menu`, () => {
      signIn([role]);
      const shell = TestBed.runInInjectionContext(() => new ShellComponent());
      expect(shell.navItems().map((item) => item.route)).toEqual(MENU[role]);
    });

    it(`opens for ${role} exactly its pages, including every page in its menu`, () => {
      signIn([role]);
      for (const [path, allowed] of Object.entries(PAGES)) {
        expect(opens(path)).withContext(path).toBe(allowed.includes(role));
      }
      for (const route of MENU[role].filter((r) => r !== '/worklist')) {
        expect(opens(route.slice(1))).withContext(`menu item ${route}`).toBeTrue();
      }
    });
  }
});
