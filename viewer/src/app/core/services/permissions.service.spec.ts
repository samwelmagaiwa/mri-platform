import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../auth/auth.service';
import { PermissionsService } from './permissions.service';

describe('PermissionsService', () => {
  const user = signal<{ username: string; roles: string[] } | null>(null);
  let svc: PermissionsService;

  const signIn = (...roles: string[]) => user.set({ username: 'someone', roles });

  beforeEach(() => {
    user.set(null);
    TestBed.configureTestingModule({
      providers: [PermissionsService, { provide: AuthService, useValue: { currentUser: user } }],
    });
    svc = TestBed.inject(PermissionsService);
  });

  it('allows what the access table gives the role and nothing else', () => {
    signIn('RADIOLOGIST');
    expect(svc.canAccess()('report_editor')).toBeTrue();
    expect(svc.canAccess()('upload_studies')).toBeFalse();
    expect(svc.canAccess()('user_management')).toBeFalse();
  });

  it('allows a user with two roles what either of them allows', () => {
    signIn('RADIOLOGIST', 'TECHNICIAN');
    expect(svc.canAccess()('report_editor')).toBeTrue();
    expect(svc.canAccess()('upload_studies')).toBeTrue();
  });

  it('follows a change of user', () => {
    signIn('ADMIN');
    expect(svc.canAccess()('system_settings')).toBeTrue();
    signIn('CLINICIAN');
    expect(svc.canAccess()('system_settings')).toBeFalse();
  });

  it('reads a role with or without the ROLE_ prefix', () => {
    signIn('ROLE_TECHNICIAN');
    expect(svc.canAccess()('intake')).toBeTrue();
  });

  it('allows nothing without a signed-in user or a role', () => {
    expect(svc.canAccess()('worklist')).toBeFalse();
    signIn();
    expect(svc.canAccess()('worklist')).toBeFalse();
  });
});
