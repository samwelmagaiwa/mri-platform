import { TestBed } from '@angular/core/testing';
import { ScanLoaderComponent } from './scan-loader.component';

describe('ScanLoaderComponent', () => {
  it('shows the real progress when it is given, else its estimate, and 100 % when done', () => {
    // detectChanges only: the loader's timer keeps the fixture from ever being "stable".
    const fixture = TestBed.createComponent(ScanLoaderComponent);
    const shown = () => {
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).querySelector('strong')?.textContent?.trim();
    };
    expect(shown()).toBe('0%');
    fixture.componentRef.setInput('progress', 37);
    expect(shown()).toBe('37%');
    fixture.componentRef.setInput('done', true);
    expect(shown()).toBe('100%');
    fixture.destroy();
  });

  it('has a small version for work that runs beside what the user is doing', () => {
    const fixture = TestBed.createComponent(ScanLoaderComponent);
    const root = () => { fixture.detectChanges(); return (fixture.nativeElement as HTMLElement).querySelector('.sl-root')!; };
    expect(root().classList).not.toContain('sl-root--compact');
    fixture.componentRef.setInput('compact', true);
    expect(root().classList).toContain('sl-root--compact');
    fixture.destroy();
  });
});
