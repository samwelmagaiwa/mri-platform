import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AuditComponent } from './audit.component';

describe('AuditComponent', () => {
  let fixture: ComponentFixture<AuditComponent>;
  let http: HttpTestingController;

  const entry = (id: number, action: string, details: Record<string, string> | null) => ({
    id, action, details, userId: null, resourceType: 'STUDY', resourceId: 's-1', outcome: 'SUCCESS',
    ipAddress: null, createdAt: '2026-12-28T10:00:00Z',
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    });
    fixture = TestBed.createComponent(AuditComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  function rows(...entries: ReturnType<typeof entry>[]): HTMLElement[] {
    http.expectOne((r) => r.url === '/api/v1/admin/audit')
      .flush({ content: entries, totalElements: entries.length, totalPages: 1, number: 0, size: 50 });
    fixture.detectChanges();
    return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('tbody tr'));
  }

  it('shows where a study was sent', () => {
    const [sent, plain] = rows(entry(1, 'STUDY_SEND_QUEUED', { node: 'CLV' }), entry(2, 'STUDY_VIEWED', null));

    expect(sent.querySelector('.res-detail')?.textContent?.trim()).toBe('node: CLV');
    expect(plain.querySelector('.res-detail')).toBeNull();
  });

  it('shows details as text, never as markup', () => {
    const [sent] = rows(entry(1, 'STUDY_SEND_QUEUED', { node: '<img src=x>' }));

    expect(sent.querySelector('img')).toBeNull();
    expect(sent.querySelector('.res-detail')?.textContent).toContain('<img src=x>');
  });
});
