import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ModelVersionsComponent } from './model-versions.component';
import { AuthService } from '../../core/auth/auth.service';
import { ModelVersion } from '../../core/models/analysis.model';

const candidate = {
  id: 'm-1', name: 'SegResNet', version: '1.0', status: 'CANDIDATE', createdAt: '2026-12-01T00:00:00Z',
} as unknown as ModelVersion;

describe('ModelVersionsComponent', () => {
  function render(isAdmin: boolean, models: ModelVersion[] = [candidate]): HTMLElement {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { isAdmin: signal(isAdmin) } },
      ],
    });
    const fixture = TestBed.createComponent(ModelVersionsComponent);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController).expectOne('/api/v1/model-versions').flush(models);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  /** "Approve" and "Retire" as whole words: everyone sees the "Approved" and "Retired" filter tabs. */
  const controls = [/AI models on \/ off/, /Register Model/, /\bApprove\b/, /\bRetire\b/];
  const buttons = (page: HTMLElement) =>
    Array.from(page.querySelectorAll('button'), (button) => button.textContent ?? '').join(' | ');

  it('shows an administrator the controls that change the registry', () => {
    const page = render(true);

    for (const control of controls) {
      expect(buttons(page)).toMatch(control);
    }
  });

  it('lets a radiologist read the registry without any of those controls', () => {
    const page = render(false);

    expect(page.textContent).toContain('SegResNet');
    for (const control of controls) {
      expect(buttons(page)).not.toMatch(control);
    }
    expect(page.querySelector('th.col-actions')).toBeNull();
  });

  it('tells a radiologist who can add a model when there is none', () => {
    const page = render(false, []);

    expect(page.textContent).toContain('Ask an administrator to register one.');
  });
});
