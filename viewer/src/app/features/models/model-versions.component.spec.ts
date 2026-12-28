import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { AuthService } from '../../core/auth/auth.service';
import { ModelVersionsComponent } from './model-versions.component';

/** The registry is open to radiologists; changing it is for administrators (API: ModelVersionController). */
describe('ModelVersionsComponent registry actions', () => {
  function textFor(role: string): string {
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, ModelVersionsComponent],
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { currentUser: signal({ username: 'someone', roles: [role] }) } },
      ],
    });
    const fixture = TestBed.createComponent(ModelVersionsComponent);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne((r) => r.url.includes('/model-versions')).flush([
      { id: '1', name: 'brain', version: '1', status: 'CANDIDATE', createdAt: '2026-01-01T00:00:00Z' },
      { id: '2', name: 'spine', version: '1', status: 'RETIRED', createdAt: '2026-01-01T00:00:00Z' },
    ]);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).textContent ?? '';
  }

  it('offers an administrator every action', () => {
    const text = textFor('ADMIN');
    for (const action of ['Register Model', 'Approve', 'Retire', 'Reinstate']) {
      expect(text).toContain(action);
    }
  });

  for (const role of ['RADIOLOGIST', 'RADIOLOGY_HOD']) {
    it(`offers ${role} none of them`, () => {
      const text = textFor(role);
      expect(text).toContain('brain');
      expect(text).not.toContain('Register Model');
      expect(text).not.toContain('Approve ');
      expect(text).not.toContain(' Retire ');
      expect(text).not.toContain('Reinstate');
    });
  }
});
