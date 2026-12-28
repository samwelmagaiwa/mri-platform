import { strict as assert } from 'node:assert';
import { after, before, describe, it } from 'node:test';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { HandleRegistry, listFolder, MAX_HEAD_BYTES, prepareWrite, readHeadInside, readInside, validHeadBytes, writeInside } from '../main/handles';
import { createAppProtocolHandler } from '../main/protocol';
import { CSP } from '../main/security';

let tmp: string;
let cd: string;
let outside: string;

before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mnh-desktop-'));
  cd = path.join(tmp, 'cd');
  outside = path.join(tmp, 'secret.txt');
  fs.mkdirSync(path.join(cd, 'DICOM'), { recursive: true });
  fs.writeFileSync(path.join(cd, 'DICOMDIR'), 'dir');
  fs.writeFileSync(path.join(cd, 'DICOM', 'I0001'), 'img');
  fs.writeFileSync(outside, 'top secret');
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('folder handles', () => {
  it('lists and reads files inside the picked folder', async () => {
    const h = new HandleRegistry().add(cd, { writable: false });
    const list = await listFolder(h);
    assert.deepEqual(list.files.map((f) => f.relPath).sort(), ['DICOM/I0001', 'DICOMDIR']);
    assert.equal((await readInside(h, 'DICOM/I0001')).toString(), 'img');
  });
  it('refuses to read outside the folder', async () => {
    const h = new HandleRegistry().add(cd, { writable: false });
    for (const bad of ['../secret.txt', '..\\secret.txt', `${outside}`, 'DICOM/../../secret.txt']) {
      await assert.rejects(readInside(h, bad), /./, bad);
    }
  });
  it('does not follow symlinks out of the folder', async (t) => {
    const link = path.join(cd, 'escape.txt');
    try { fs.symlinkSync(outside, link); } catch { t.skip('symlinks not permitted on this machine'); return; }
    const h = new HandleRegistry().add(cd, { writable: false });
    await assert.rejects(readInside(h, 'escape.txt'));
    assert.ok(!(await listFolder(h)).files.some((f) => f.relPath === 'escape.txt'));
    fs.rmSync(link);
  });
  it('only reads picked files for a file handle', async () => {
    const h = new HandleRegistry().add(cd, { writable: false, files: ['DICOMDIR'] });
    assert.equal((await readInside(h, 'DICOMDIR')).toString(), 'dir');
    await assert.rejects(readInside(h, 'DICOM/I0001'));
  });
  it('writes only into folders opened for writing, never outside', async () => {
    const reg = new HandleRegistry();
    await assert.rejects(writeInside(reg.add(cd, { writable: false }), 'x.txt', new Uint8Array(1)));
    const w = reg.add(path.join(tmp, 'out'), { writable: true });
    fs.mkdirSync(w.root);
    await writeInside(w, 'study/IM0001.dcm', new Uint8Array([1, 2, 3]));
    assert.deepEqual([...fs.readFileSync(path.join(w.root, 'study', 'IM0001.dcm'))], [1, 2, 3]);
    for (const bad of ['../evil.txt', 'a/../../evil.txt', 'CON', 'C:\\evil.txt', '/evil.txt']) await assert.rejects(prepareWrite(w, bad), /./, bad);
    assert.ok(!fs.existsSync(path.join(tmp, 'evil.txt')));
  });
});

describe('header reads', () => {
  const big = () => path.join(cd, 'DICOM', 'big.bin');
  before(() => fs.writeFileSync(big(), Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251))));

  it('returns only the first bytes of a long file', async () => {
    const h = new HandleRegistry().add(cd, { writable: false });
    const head = await readHeadInside(h, 'DICOM/big.bin', 300);
    assert.equal(head.length, 300);
    assert.deepEqual([...head.subarray(0, 4)], [0, 1, 2, 3]);
    assert.deepEqual([...head.subarray(296)], [296 % 251, 297 % 251, 298 % 251, 299 % 251]);
  });
  it('returns the whole file when it is shorter than asked', async () => {
    const h = new HandleRegistry().add(cd, { writable: false });
    assert.equal((await readHeadInside(h, 'DICOM/I0001', 4096)).toString(), 'img');
  });
  it('returns nothing for an empty file', async () => {
    fs.writeFileSync(path.join(cd, 'empty.bin'), '');
    const h = new HandleRegistry().add(cd, { writable: false });
    assert.equal((await readHeadInside(h, 'empty.bin', 128)).length, 0);
  });
  it('accepts only whole byte counts from 1 to the cap', () => {
    assert.equal(validHeadBytes(1), 1);
    assert.equal(validHeadBytes(MAX_HEAD_BYTES), MAX_HEAD_BYTES);
    for (const bad of [0, -1, 1.5, NaN, Infinity, MAX_HEAD_BYTES + 1, Number.MAX_SAFE_INTEGER + 2, '64', null, undefined, {}, [], true]) {
      assert.throws(() => validHeadBytes(bad), /./, String(bad));
    }
  });
  it('refuses a bad size before touching the disk', async () => {
    const h = new HandleRegistry().add(cd, { writable: false });
    for (const bad of [0, MAX_HEAD_BYTES + 1, 2.5, Number.NaN]) await assert.rejects(readHeadInside(h, 'DICOM/big.bin', bad), /./, String(bad));
  });
  it('refuses to read outside the folder', async () => {
    const h = new HandleRegistry().add(cd, { writable: false });
    for (const bad of ['../secret.txt', '..\\secret.txt', outside, 'DICOM/../../secret.txt', 'C:\\Windows\\win.ini', '']) {
      await assert.rejects(readHeadInside(h, bad, 64), /./, bad);
    }
  });
  it('does not follow a symlink out of the folder', async (t) => {
    const link = path.join(cd, 'escape-head.txt');
    try { fs.symlinkSync(outside, link); } catch { t.skip('symlinks not permitted on this machine'); return; }
    const h = new HandleRegistry().add(cd, { writable: false });
    await assert.rejects(readHeadInside(h, 'escape-head.txt', 64));
    fs.rmSync(link);
  });
  it('refuses a directory and a missing file', async () => {
    const h = new HandleRegistry().add(cd, { writable: false });
    await assert.rejects(readHeadInside(h, 'DICOM', 64));
    await assert.rejects(readHeadInside(h, 'DICOM/nope.dcm', 64));
  });
  it('only reads picked files for a file handle', async () => {
    const h = new HandleRegistry().add(cd, { writable: false, files: ['DICOMDIR'] });
    assert.equal((await readHeadInside(h, 'DICOMDIR', 16)).toString(), 'dir');
    await assert.rejects(readHeadInside(h, 'DICOM/big.bin', 16));
  });
});

describe('app protocol', () => {
  let renderer: string;
  const handles = new HandleRegistry();
  let handler: (r: Request) => Promise<Response>;
  before(() => {
    renderer = path.join(tmp, 'renderer');
    fs.mkdirSync(path.join(renderer, 'wasm'), { recursive: true });
    fs.writeFileSync(path.join(renderer, 'index.html'), '<!doctype html><title>x</title>');
    fs.writeFileSync(path.join(renderer, 'main-ABCDEFGH.js'), 'export {}');
    fs.writeFileSync(path.join(renderer, 'chunk-B-4vT_h9.js'), 'export {}');
    fs.writeFileSync(path.join(renderer, 'decode-settings.js'), 'export {}');
    fs.writeFileSync(path.join(renderer, 'wasm', 'a.wasm'), Buffer.from([0, 0x61, 0x73, 0x6d]));
    handler = createAppProtocolHandler({ rendererDir: renderer, handles, api: async () => new Response('api') });
  });
  const get = (p: string, init?: RequestInit) => handler(new Request(`app://pacsplus${p}`, init));

  it('serves the shell with CSP and correct MIME types', async () => {
    const html = await get('/');
    assert.equal(html.status, 200);
    assert.equal(html.headers.get('content-security-policy'), CSP);
    assert.equal((await get('/wasm/a.wasm')).headers.get('content-type'), 'application/wasm');
    assert.match((await get('/main-ABCDEFGH.js')).headers.get('cache-control') ?? '', /immutable/);
    assert.equal((await get('/wasm/a.wasm')).headers.get('cache-control'), 'no-cache');
  });
  it('caches only content-hashed build files forever', async () => {
    assert.match((await get('/chunk-B-4vT_h9.js')).headers.get('cache-control') ?? '', /immutable/);
    // "-settings" is eight characters long too, but the file is not a build output.
    assert.equal((await get('/decode-settings.js')).headers.get('cache-control'), 'no-cache');
  });
  it('falls back to index.html for client routes but 404s missing assets', async () => {
    assert.equal((await get('/worklist')).status, 200);
    assert.equal((await get('/missing.js')).status, 404);
  });
  it('blocks traversal and non-GET methods on files', async () => {
    assert.notEqual((await get('/..%2f..%2fsecret.txt')).status, 200);
    assert.equal((await get('/index.html', { method: 'POST', body: 'x' })).status, 405);
  });
  it('routes /api/ to the proxy and serves local files by handle', async () => {
    assert.equal(await (await get('/api/v1/x')).text(), 'api');
    const h = handles.add(cd, { writable: false });
    assert.equal(await (await get(`/local/${h.id}/DICOM/I0001`)).text(), 'img');
    assert.equal((await get(`/local/${h.id}/../secret.txt`)).status, 400);
    assert.equal((await get(`/local/${h.id}/..%2fsecret.txt`)).status, 400);
    assert.equal((await get('/local/not-a-uuid/DICOMDIR')).status, 400);
    assert.equal((await get('/local/123e4567-e89b-12d3-a456-426614174000/DICOMDIR')).status, 404);
  });
});

describe('preload / main channel agreement', () => {
  it('every channel the preload calls is handled in main and vice versa', () => {
    const root = path.resolve(__dirname, '..', '..');
    const pre = fs.readFileSync(path.join(root, 'src', 'preload', 'preload.ts'), 'utf8');
    const ipc = fs.readFileSync(path.join(root, 'src', 'main', 'ipc.ts'), 'utf8');
    const used = new Set([...pre.matchAll(/'(desktop:[a-z-]+)'/g)].map((m) => m[1]));
    const handled = new Set([...ipc.matchAll(/handle(?:<[^>]*>)?\('(desktop:[a-z-]+)'/g)].map((m) => m[1]));
    used.delete('desktop:session-expired');
    assert.deepEqual([...used].sort(), [...handled].sort());
  });
});
