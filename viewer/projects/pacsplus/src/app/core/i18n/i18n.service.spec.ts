import { Component, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { I18nError, I18nService } from './i18n.service';
import { TPipe } from './t.pipe';

@Component({
    imports: [TPipe],
    changeDetection: ChangeDetectionStrategy.Eager,
    template: `<p id="a">{{ 'common.cancel' | t }}</p><p id="b">{{ 'xd.mpThisExam' | t: { id: id, name: name } }}</p>`
})
class HostComponent {
  id = '1';
  name = 'Doe';
}

describe('I18nService', () => {
  beforeEach(() => {
    localStorage.removeItem('pp.lang');
    TestBed.resetTestingModule();
  });

  // Specs run in random order: leave no language behind for the ones that read English labels.
  afterEach(() => {
    localStorage.removeItem('pp.lang');
    document.documentElement.lang = 'en';
  });

  it('starts in English', () => {
    const i18n = TestBed.inject(I18nService);
    expect(i18n.lang()).toBe('en');
    expect(i18n.t('common.cancel')).toBe('Cancel');
    expect(document.documentElement.lang).toBe('en');
  });

  it('switches at runtime, remembers the choice and tags the document language', () => {
    const i18n = TestBed.inject(I18nService);
    i18n.setLang('sw');
    expect(i18n.t('common.cancel')).toBe('Ghairi');
    expect(localStorage.getItem('pp.lang')).toBe('sw');
    expect(document.documentElement.lang).toBe('sw');
    i18n.setLang('en');
    expect(i18n.t('common.cancel')).toBe('Cancel');
  });

  it('opens in the remembered language', () => {
    localStorage.setItem('pp.lang', 'sw');
    expect(TestBed.inject(I18nService).lang()).toBe('sw');
  });

  it('ignores a stored or requested language it does not know', () => {
    localStorage.setItem('pp.lang', '<script>');
    const i18n = TestBed.inject(I18nService);
    expect(i18n.lang()).toBe('en');
    i18n.setLang('fr' as never);
    expect(i18n.lang()).toBe('en');
    expect(localStorage.getItem('pp.lang')).toBe('<script>'); // not overwritten by an invalid request
  });

  it('follows a language chosen in another window', () => {
    const i18n = TestBed.inject(I18nService);
    window.dispatchEvent(new StorageEvent('storage', { key: 'pp.lang', newValue: 'sw' }));
    expect(i18n.lang()).toBe('sw');
    window.dispatchEvent(new StorageEvent('storage', { key: 'pp.lang', newValue: 'xx' }));
    expect(i18n.lang()).toBe('sw');
  });

  it('turns an I18nError into text of the current language, anything else into the fallback', () => {
    const i18n = TestBed.inject(I18nService);
    const err = new I18nError('err.noImages');
    expect(err.message).toBe('This exam has no images yet.');
    expect(i18n.errorText(err, 'vc.openFail')).toBe('This exam has no images yet.');
    i18n.setLang('sw');
    expect(i18n.errorText(err, 'vc.openFail')).toBe('Uchunguzi huu bado hauna picha.');
    expect(i18n.errorText(new Error('boom'), 'vc.openFail')).toBe('Uchunguzi haukuweza kufunguliwa.');
  });

  describe('t pipe', () => {
    it('re-renders when the language changes', () => {
      const fixture = TestBed.createComponent(HostComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('#a')?.textContent).toBe('Cancel');
      TestBed.inject(I18nService).setLang('sw');
      fixture.detectChanges();
      expect(el.querySelector('#a')?.textContent).toBe('Ghairi');
    });

    it('renders translations and parameters as text, never as HTML', () => {
      const fixture = TestBed.createComponent(HostComponent);
      const host = fixture.componentInstance;
      host.name = '<img src="x" onerror="window.__pwned = true"><b>bold</b>';
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('img')).toBeNull();
      expect(el.querySelector('b')).toBeNull();
      expect(el.querySelector('#b')?.textContent).toBe(`This exam: 1 ${host.name}`);
      expect((window as unknown as { __pwned?: boolean }).__pwned).toBeUndefined();
    });
  });
});
