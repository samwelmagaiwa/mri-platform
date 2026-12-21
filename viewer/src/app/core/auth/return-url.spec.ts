import { safeReturnUrl } from './return-url';

describe('safeReturnUrl', () => {
  it('accepts a path inside the app, keeping its query and fragment', () => {
    expect(safeReturnUrl('/share/abc_DEF-123')).toBe('/share/abc_DEF-123');
    expect(safeReturnUrl('/study/1234?tab=reports#top')).toBe('/study/1234?tab=reports#top');
  });

  it('refuses anything that could leave the site', () => {
    for (const evil of [
      'https://evil.example', 'http://evil.example/x', '//evil.example', '///evil.example',
      '/\\evil.example', '\\\\evil.example', 'javascript:alert(1)', 'data:text/html,x', 'evil.example',
      '/ok\n//evil.example', '/ok\r\nLocation: x', '/a\\b',
    ]) {
      expect(safeReturnUrl(evil)).withContext(evil).toBeNull();
    }
  });

  it('refuses empty, non-string and oversized values', () => {
    for (const v of ['', null, undefined, 42, {}, '/' + 'a'.repeat(2048)]) {
      expect(safeReturnUrl(v)).toBeNull();
    }
  });

  it('never returns to the sign-in page itself', () => {
    expect(safeReturnUrl('/login')).toBeNull();
    expect(safeReturnUrl('/login?returnUrl=%2Fshare%2Fx')).toBeNull();
  });
});
