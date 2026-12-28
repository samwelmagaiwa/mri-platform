import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { NotificationPrefsComponent } from './notification-prefs.component';

describe('NotificationPrefsComponent', () => {
  const url = '/api/v1/me/notification-preferences';
  let fixture: ComponentFixture<NotificationPrefsComponent>;
  let http: HttpTestingController;
  let page: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations()],
    });
    fixture = TestBed.createComponent(NotificationPrefsComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(url).flush({ emailOnStatArrived: true });
    fixture.detectChanges();
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => http.verify());

  it('offers the STAT e-mail only', () => {
    const names = Array.from(page.querySelectorAll('.notif-desc strong'), (e) => e.textContent?.trim());

    expect(names).toEqual(['STAT study arrived']);
    expect(page.querySelectorAll('mat-slide-toggle').length).toBe(1);
  });

  it('saves the STAT choice', () => {
    page.querySelector<HTMLButtonElement>('mat-slide-toggle button')!.click();

    const save = http.expectOne(url);
    expect(save.request.method).toBe('PUT');
    expect(save.request.body).toEqual({ emailOnStatArrived: false });
    save.flush({});
  });
});
