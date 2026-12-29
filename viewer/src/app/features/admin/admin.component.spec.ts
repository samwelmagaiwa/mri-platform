import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { AdminComponent } from './admin.component';
import { routes } from '../../app.routes';
import { AuthService } from '../../core/auth/auth.service';
import { FeaturePermission } from '../../core/services/permissions.service';

const saved: FeaturePermission[] = [
  { featureKey: 'upload_studies', role: 'TECHNICIAN',    allowed: true },
  { featureKey: 'upload_studies', role: 'RADIOLOGY_HOD', allowed: true },
  { featureKey: 'disc_burn',      role: 'TECHNICIAN',    allowed: true },
];

describe('AdminComponent access matrix', () => {
  let component: AdminComponent;
  let element: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { currentUser: () => ({ username: 'admin', roles: ['ADMIN'] }) } },
      ],
    });
    const fixture = TestBed.createComponent(AdminComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/api/v1/admin/users').flush([]);
    http.expectOne('/api/v1/admin/feature-permissions').flush(saved);
    component = fixture.componentInstance;
    component.togglePermMatrix();
    fixture.detectChanges();
    element = fixture.nativeElement as HTMLElement;
  });

  const cell = (label: string, role: string) =>
    element.querySelector<HTMLButtonElement>(`button.perm-cell[aria-label^="${label}, ${role}:"]`)!;

  it('lets the administrator change a page the role can open', () => {
    expect(cell('Upload Studies', 'Technician').disabled).toBeFalse();

    cell('Upload Studies', 'Technician').click();

    expect(component.isAllowed('upload_studies', 'TECHNICIAN')).toBeFalse();
    expect(component.permDirty()).toBeTrue();
  });

  it('locks off a page that refuses the role, even where it was saved as granted', () => {
    for (const [label, role] of [['Upload Studies', 'R.HOD'], ['User Management', 'Radiologist'], ['Audit Log', 'Technician']]) {
      expect(cell(label, role).disabled).withContext(`${label} / ${role}`).toBeTrue();
      expect(cell(label, role).classList).withContext(`${label} / ${role}`).not.toContain('perm-on');
      expect(cell(label, role).textContent!.trim()).withContext(`${label} / ${role}`).toBe('lock');
    }
    expect(cell('Upload Studies', 'R.HOD').getAttribute('aria-label')).toContain('R.HOD cannot open this page');

    component.togglePerm('audit_log', 'TECHNICIAN');

    expect(component.permDirty()).toBeFalse();
  });

  it('says which settings nothing reads yet and does not let them look as if they act', () => {
    expect(cell('Disc Burn (CD/DVD)', 'Technician').disabled).toBeTrue();
    expect(cell('Disc Burn (CD/DVD)', 'Technician').getAttribute('aria-label')).toContain('would have no effect');
    expect(element.textContent).toContain('not used yet');
  });
});
