import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withXhr } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { APP_ROLES, FEATURE_KEYS, rolesFor } from '../../core/auth/feature-access';
import { AdminComponent, FEATURES } from './admin.component';

describe('AdminComponent role permissions', () => {
  function open() {
    TestBed.configureTestingModule({
      imports: [NoopAnimationsModule, AdminComponent],
      providers: [provideHttpClient(withXhr()), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(AdminComponent);
    fixture.componentInstance.togglePermMatrix();
    fixture.detectChanges();
    return fixture;
  }

  it('has a row for every capability in the access table', () => {
    expect(FEATURES.map((f) => f.featureKey).sort()).toEqual([...FEATURE_KEYS].sort());
  });

  it('shows what each role can do, exactly as the access table says', () => {
    const rows = open().nativeElement.querySelectorAll('.perm-table tr.perm-row') as NodeListOf<HTMLElement>;
    expect(rows.length).toBe(FEATURES.length);
    rows.forEach((row, i) => {
      const feature = FEATURES[i].featureKey;
      const ticked = APP_ROLES.filter((_, col) => !!row.querySelectorAll('td.col-role')[col].querySelector('.perm-yes'));
      expect(ticked).withContext(feature).toEqual(APP_ROLES.filter((role) => rolesFor(feature).includes(role)));
    });
  });

  it('offers nothing to change in the table', () => {
    const host = open().nativeElement as HTMLElement;
    expect(host.querySelector('.perm-table button, .perm-table input')).toBeNull();
    expect(host.querySelector('.perm-note')?.textContent).toContain('cannot be edited');
  });
});
