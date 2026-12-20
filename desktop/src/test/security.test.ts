import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import * as path from 'node:path';
import {
  filterRequestHeaders, filterResponseHeaders, isAppUrl, normalizeServerUrl, parsePngDataUrl, resolveStaticPath, safeRelPath, sanitizeFileName,
  validateApiRequest, validateViewerRequest,
} from '../main/security';

describe('normalizeServerUrl', () => {
  it('accepts http and https origins and defaults to http', () => {
    assert.deepEqual(normalizeServerUrl('http://pacs.mloganzila.or.tz'), { ok: true, url: 'http://pacs.mloganzila.or.tz', secure: false });
    assert.deepEqual(normalizeServerUrl('https://pacs.example.org:8443/'), { ok: true, url: 'https://pacs.example.org:8443', secure: true });
    assert.deepEqual(normalizeServerUrl('192.168.30.246'), { ok: true, url: 'http://192.168.30.246', secure: false });
  });
  it('rejects anything but a bare origin', () => {
    for (const bad of ['', '   ', 'ftp://x.org', 'javascript:alert(1)', 'file:///c:/x', 'http://u:p@host', 'http://host/path', 'http://host/?q=1', 'http://host/#x', 'http://', 'a'.repeat(300)]) {
      assert.equal(normalizeServerUrl(bad).ok, false, bad);
    }
  });
});

describe('validateApiRequest', () => {
  it('allows /api/v1 requests with the standard methods', () => {
    assert.equal(validateApiRequest('GET', '/api/v1/studies?page=0&sort=receivedAt,desc'), null);
    assert.equal(validateApiRequest('post', '/api/v1/auth/login'), null);
  });
  it('rejects other prefixes, methods, traversal and encoded separators', () => {
    assert.ok(validateApiRequest('GET', '/api/v2/x'));
    assert.ok(validateApiRequest('GET', '/actuator/health'));
    assert.ok(validateApiRequest('TRACE', '/api/v1/x'));
    assert.ok(validateApiRequest('CONNECT', '/api/v1/x'));
    assert.ok(validateApiRequest('GET', '/api/v1/../admin'));
    assert.ok(validateApiRequest('GET', '/api/v1/%2e%2e/admin'));
    assert.ok(validateApiRequest('GET', '/api/v1/a%2Fb'));
    assert.ok(validateApiRequest('GET', '/api/v1/a%5cb'));
    assert.ok(validateApiRequest('GET', '/api/v1/a\\b'));
    assert.ok(validateApiRequest('GET', '/api/v1/a\r\nHost: evil'));
    assert.ok(validateApiRequest('GET', `/api/v1/${'a'.repeat(9000)}`));
  });
});

describe('header filtering', () => {
  it('never forwards credentials or routing headers upstream', () => {
    const out = filterRequestHeaders([['Cookie', 'a=b'], ['Authorization', 'Bearer x'], ['Host', 'evil'], ['Origin', 'app://x'], ['Accept', 'application/json'], ['X-Forwarded-For', '1.1.1.1'], ['Sec-CH-UA', 'x']]);
    assert.deepEqual(out, [['accept', 'application/json']]);
  });
  it('never lets cookies, CORS or CSP of the server reach the renderer', () => {
    const out = filterResponseHeaders([['Set-Cookie', 'a=b'], ['Access-Control-Allow-Origin', '*'], ['Content-Security-Policy', 'x'], ['Content-Type', 'application/json'], ['Content-Encoding', 'gzip']]);
    assert.deepEqual(out, [['content-type', 'application/json']]);
  });
});

describe('static path resolution', () => {
  const root = path.resolve('C:/app/renderer');
  it('maps normal paths below the root', () => {
    assert.equal(resolveStaticPath(root, '/main-ABCD1234.js'), path.join(root, 'main-ABCD1234.js'));
    assert.equal(resolveStaticPath(root, '/workers/decode.js'), path.join(root, 'workers', 'decode.js'));
  });
  it('refuses traversal in every encoding', () => {
    for (const bad of ['/../secret', '/%2e%2e/secret', '/a/..%2f..%2fsecret', '/..\\secret', '/C:/Windows/win.ini', '/a%00b', '/a/%5c..%5csecret']) {
      assert.equal(resolveStaticPath(root, bad), null, bad);
    }
  });
});

describe('safeRelPath / sanitizeFileName', () => {
  it('accepts DICOM CD style paths', () => {
    assert.deepEqual(safeRelPath('DICOMDIR'), ['DICOMDIR']);
    assert.deepEqual(safeRelPath('DICOM/S0001/I0001'), ['DICOM', 'S0001', 'I0001']);
    assert.deepEqual(safeRelPath('a\\b.dcm'), ['a', 'b.dcm']);
  });
  it('rejects absolute, drive, traversal, device and trailing-dot names', () => {
    for (const bad of ['', '/etc/passwd', '\\\\server\\share', 'C:\\x', 'c:x', '../x', 'a/../../x', 'a//..', 'CON', 'dir/NUL.txt', 'LPT1', 'file.', 'file ', 'a/b:stream', 'x'.repeat(500)]) {
      assert.equal(safeRelPath(bad), null, bad);
    }
  });
  it('sanitises download names', () => {
    assert.equal(sanitizeFileName('..\\..\\evil.exe'), 'evil.exe');
    assert.equal(sanitizeFileName('a<b>c:d|e?.pdf'), 'a_b_c_d_e_.pdf');
    assert.equal(sanitizeFileName('CON'), '_CON');
    assert.equal(sanitizeFileName(''), 'download');
    assert.equal(sanitizeFileName('x'.repeat(300)).length, 120);
  });
});

describe('validateViewerRequest', () => {
  const id = '123e4567-e89b-12d3-a456-426614174000';
  it('accepts platform studies and local studies', () => {
    assert.deepEqual(validateViewerRequest({ studyIds: [id] }), { ok: true, value: { studyIds: [id], mode: 'normal' } });
    const local = validateViewerRequest({ studyIds: [], localHandleId: id, localStudyUids: ['1.2.840.1'], mode: 'compare' });
    assert.equal(local.ok, true);
  });
  it('rejects anything that could inject into the URL hash', () => {
    for (const bad of [null, 'x', { studyIds: ['x&evil=1'] }, { studyIds: [] }, { studyIds: [id], mode: 'admin' }, { studyIds: [id, id, id, id, id, id, id, id, id] },
      { studyIds: [], localHandleId: 'x', localStudyUids: ['1.2'] }, { studyIds: [], localHandleId: id, localStudyUids: ['1.2&x'] }, { studyIds: [], localHandleId: id }]) {
      assert.equal(validateViewerRequest(bad).ok, false, JSON.stringify(bad));
    }
  });
});

describe('misc', () => {
  it('only treats app://pacsplus as the app origin', () => {
    assert.equal(isAppUrl('app://pacsplus/index.html#/x'), true);
    for (const bad of ['http://pacsplus/', 'app://evil/', 'app://pacsplus.evil.com/', 'file:///x', 'nonsense']) assert.equal(isAppUrl(bad), false, bad);
  });
  it('accepts real PNG data URLs only', () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
    assert.ok(parsePngDataUrl(`data:image/png;base64,${png.toString('base64')}`));
    assert.equal(parsePngDataUrl(`data:image/svg+xml;base64,${png.toString('base64')}`), null);
    assert.equal(parsePngDataUrl(`data:image/png;base64,${Buffer.from('not a png at all, really').toString('base64')}`), null);
  });
});
