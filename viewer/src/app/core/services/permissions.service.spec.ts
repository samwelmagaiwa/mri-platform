import { TestBed } from '@angular/core/testing';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { PermissionsService, FeaturePermission } from './permissions.service';
import { AuthService } from '../auth/auth.service';

describe('PermissionsService', () => {
  let svc: PermissionsService;
  let http: HttpTestingController;
  let authSvc: jasmine.SpyObj<AuthService>;

  const makeAuth = (roles: string[]) => {
    authSvc = jasmine.createSpyObj('AuthService', ['currentUser']);
    authSvc.currentUser.and.returnValue({ username: 'u', roles });
    return authSvc;
  };

  const setup = (roles: string[]) => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        PermissionsService,
        { provide: AuthService, useValue: makeAuth(roles) },
      ],
    });
    svc = TestBed.inject(PermissionsService);
    http = TestBed.inject(HttpTestingController);
  };

  afterEach(() => http?.verify());

  describe('default permissions (before API call)', () => {
    beforeEach(() => setup(['CLINICIAN']));

    it('CLINICIAN can access clinician_portal', () => {
      expect(svc.canAccess()('clinician_portal')).toBeTrue();
    });

    it('CLINICIAN cannot access user_management', () => {
      expect(svc.canAccess()('user_management')).toBeFalse();
    });
  });

  describe('ADMIN defaults', () => {
    beforeEach(() => setup(['ADMIN']));

    it('ADMIN can access statistics_dashboard', () => {
      expect(svc.canAccess()('statistics_dashboard')).toBeTrue();
    });

    it('ADMIN cannot access clinician_portal by default', () => {
      expect(svc.canAccess()('clinician_portal')).toBeFalse();
    });
  });

  describe('load()', () => {
    beforeEach(() => setup(['ADMIN']));

    it('replaces defaults with API response', () => {
      const apiData: FeaturePermission[] = [
        { featureKey: 'statistics_dashboard', role: 'ADMIN', allowed: false },
        { featureKey: 'clinician_portal',     role: 'ADMIN', allowed: true  },
      ];
      svc.load().subscribe();
      http.expectOne('/api/v1/admin/feature-permissions').flush(apiData);
      // After API load: ADMIN's stats_dashboard is now false
      expect(svc.canAccess()('statistics_dashboard')).toBeFalse();
      // And clinician_portal is now true
      expect(svc.canAccess()('clinician_portal')).toBeTrue();
      expect(svc.loaded()).toBeTrue();
    });

    it('keeps defaults and marks loaded on HTTP error', () => {
      svc.load().subscribe();
      http.expectOne('/api/v1/admin/feature-permissions')
        .flush('error', { status: 500, statusText: 'Server Error' });
      expect(svc.loaded()).toBeTrue();
      // Default for ADMIN statistics_dashboard still true
      expect(svc.canAccess()('statistics_dashboard')).toBeTrue();
    });

    it('ignores empty API response', () => {
      svc.load().subscribe();
      http.expectOne('/api/v1/admin/feature-permissions').flush([]);
      // Defaults unchanged
      expect(svc.canAccess()('statistics_dashboard')).toBeTrue();
    });
  });

  describe('saveAll()', () => {
    beforeEach(() => setup(['ADMIN']));

    it('PUTs updates and applies returned permissions', () => {
      const updates: FeaturePermission[] = [
        { featureKey: 'worklist', role: 'CLINICIAN', allowed: false },
      ];
      svc.saveAll(updates).subscribe();
      const req = http.expectOne('/api/v1/admin/feature-permissions');
      expect(req.request.method).toBe('PUT');
      req.flush(updates);
    });
  });

  describe('RADIOLOGIST permissions', () => {
    beforeEach(() => setup(['RADIOLOGIST']));

    it('can access report_editor', () => {
      expect(svc.canAccess()('report_editor')).toBeTrue();
    });

    it('cannot access user_management', () => {
      expect(svc.canAccess()('user_management')).toBeFalse();
    });
  });

  describe('load() for someone who is not an administrator', () => {
    const mine = '/api/v1/me/feature-permissions';

    beforeEach(() => setup(['TECHNICIAN']));

    it('asks only for the rows of their own roles and applies them', () => {
      svc.load().subscribe();
      http.expectOne(mine).flush([{ featureKey: 'upload_studies', role: 'TECHNICIAN', allowed: false }]);

      expect(svc.canAccess()('upload_studies')).toBeFalse();
      expect(svc.loaded()).toBeTrue();
    });

    it('keeps the built-in values when the request fails', () => {
      svc.load().subscribe();
      http.expectOne(mine).flush('error', { status: 500, statusText: 'Server Error' });

      expect(svc.canAccess()('upload_studies')).toBeTrue();
      expect(svc.loaded()).toBeTrue();
    });

    it('drops the rows of whoever was signed in before', () => {
      svc.load().subscribe();
      http.expectOne(mine).flush([{ featureKey: 'intake', role: 'TECHNICIAN', allowed: false }]);

      authSvc.currentUser.and.returnValue({ username: 'someone-else', roles: ['RADIOLOGIST'] });
      svc.load().subscribe();

      // before the answer arrives, the new user sees the built-in values, not the previous user's rows
      expect(svc.loaded()).toBeFalse();
      expect(svc.canAccess()('report_editor')).toBeTrue();
      http.expectOne(mine).flush([]);
      expect(svc.canAccess()('report_editor')).toBeTrue();
    });
  });
});
