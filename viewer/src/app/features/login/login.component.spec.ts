import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { LoginComponent } from './login.component';

describe('LoginComponent', () => {
  let fixture: ComponentFixture<LoginComponent>;
  let page: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations()],
    });
    fixture = TestBed.createComponent(LoginComponent);
    fixture.detectChanges();
    page = fixture.nativeElement as HTMLElement;
  });

  const inButton = (selector: string) => page.querySelector(`button.submit-btn > ${selector}`);
  const label = () => inButton('.mdc-button__label')?.textContent?.trim();

  it('puts the sign-in icon beside the label, not inside it', () => {
    expect(inButton('mat-icon')?.textContent?.trim()).toBe('login');
    expect(label()).toBe('Authenticate & Enter System');
  });

  it('keeps the same layout while signing in', () => {
    fixture.componentInstance.loading.set(true);
    fixture.detectChanges();

    expect(inButton('mat-spinner')).not.toBeNull();
    expect(label()).toBe('Authenticating…');
  });

  it('does not claim that the connection is encrypted', () => {
    expect(page.textContent).not.toMatch(/TLS|SSL|encrypt/i);
  });
});
