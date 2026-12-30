import { strict as assert } from 'node:assert';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { after, afterEach, before, describe, it } from 'node:test';
import type { UpdateState } from '../shared/update-types';
import { compareVersions, createManifest, installerFileName, MAX_MANIFEST_BYTES, MAX_INSTALLER_BYTES, parseVersion, signManifest, UpdateError, verifyManifest } from '../main/update-manifest';
import { hashFile, Updater, type UpdaterDeps } from '../main/updater';
import { UPDATE_PUBLIC_KEY } from '../main/update-key';

const keys = crypto.generateKeyPairSync('ed25519');
const PUB = keys.publicKey.export({ type: 'spki', format: 'pem' }) as string;
const PRIV = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const other = crypto.generateKeyPairSync('ed25519');
const OTHER_PRIV = other.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

const sha = (b: Uint8Array): string => crypto.createHash('sha512').update(b).digest('hex');
const INSTALLER = Buffer.from(Array.from({ length: 6000 }, (_, i) => (i * 7) % 251));
const publish = (version: string, installer: Buffer = INSTALLER, notes?: string) =>
  createManifest({ version, size: installer.length, sha512: sha(installer), publishedAt: new Date('2026-12-22T10:00:00Z'), notes });

describe('versions', () => {
  it('reads three-part versions only', () => {
    assert.deepEqual(parseVersion('1.2.3'), [1, 2, 3]);
    for (const bad of ['1.2', '1.2.3.4', 'v1.2.3', '1.2.3-beta', '1.2.x', '', ' 1.2.3', '1.2.3\n', '-1.2.3', '12345.0.0', 5, null, undefined]) {
      assert.equal(parseVersion(bad), null, String(bad));
    }
  });
  it('orders by number, not by text', () => {
    assert.ok(compareVersions('1.10.0', '1.9.9') > 0);
    assert.ok(compareVersions('1.0.0', '1.0.1') < 0);
    assert.equal(compareVersions('2.3.4', '2.3.4'), 0);
    assert.throws(() => compareVersions('1.0', '1.0.0'), UpdateError);
  });
  it('names the installer from the version alone', () => {
    assert.equal(installerFileName('1.2.3'), 'MNH-Mloganzila PACS-Setup-1.2.3.exe');
    assert.throws(() => installerFileName('../1.2.3'), UpdateError);
  });
});

describe('signed manifest', () => {
  const text = publish('1.2.0', INSTALLER, 'Faster loading.');
  const bytes = Buffer.from(text);
  const sig = signManifest(bytes, PRIV);

  it('verifies what the publisher signed and returns validated values', () => {
    const m = verifyManifest(bytes, sig, PUB);
    assert.equal(m.version, '1.2.0');
    assert.equal(m.file, 'MNH-Mloganzila PACS-Setup-1.2.0.exe');
    assert.equal(m.size, INSTALLER.length);
    assert.equal(m.sha512, sha(INSTALLER));
    assert.equal(m.notes, 'Faster loading.');
  });
  it('ships with a usable public key', () => {
    assert.equal(crypto.createPublicKey(UPDATE_PUBLIC_KEY).asymmetricKeyType, 'ed25519');
  });
  it('refuses a manifest changed by a single byte', () => {
    for (const i of [0, 10, bytes.length - 3]) {
      const t = Buffer.from(bytes);
      t[i] ^= 1;
      assert.throws(() => verifyManifest(t, sig, PUB), (e: unknown) => e instanceof UpdateError && e.code === 'signature', `byte ${i}`);
    }
  });
  it('refuses a manifest signed by another key', () => {
    assert.throws(() => verifyManifest(bytes, signManifest(bytes, OTHER_PRIV), PUB), (e: unknown) => e instanceof UpdateError && e.code === 'signature');
  });
  it('refuses missing, malformed and truncated signatures', () => {
    for (const bad of ['', 'AAAA', sig.slice(0, -4), `${sig}A`, sig.replace(/.$/, '!'), '   ', 'not base64 at all ']) {
      assert.throws(() => verifyManifest(bytes, bad, PUB), (e: unknown) => e instanceof UpdateError && e.code === 'signature', JSON.stringify(bad));
    }
  });
  it('refuses when the built-in key is not a usable Ed25519 key', () => {
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }) as string;
    for (const bad of ['', 'junk', rsa]) {
      assert.throws(() => verifyManifest(bytes, sig, bad), (e: unknown) => e instanceof UpdateError && e.code === 'signature');
    }
  });
  it('refuses empty and oversized manifests before anything else', () => {
    assert.throws(() => verifyManifest(Buffer.alloc(0), sig, PUB), (e: unknown) => e instanceof UpdateError && e.code === 'invalid');
    const big = Buffer.alloc(MAX_MANIFEST_BYTES + 1, 32);
    assert.throws(() => verifyManifest(big, signManifest(big, PRIV), PUB), (e: unknown) => e instanceof UpdateError && e.code === 'invalid');
  });

  function signed(obj: unknown) {
    const b = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj));
    return () => verifyManifest(b, signManifest(b, PRIV), PUB);
  }
  const good = JSON.parse(text) as Record<string, unknown>;
  const invalid = (e: unknown): boolean => e instanceof UpdateError && e.code === 'invalid';

  it('refuses a signed manifest that is not valid JSON or not an object', () => {
    for (const s of ['{not json', '[]', '"x"', 'null', '5']) assert.throws(signed(s), invalid, s);
  });
  it('refuses a signed manifest with wrong or hostile values', () => {
    const cases: Record<string, unknown> = {
      schema: 2, product: 'other-app', version: '1.2', file: '../MNH-Mloganzila PACS-Setup-1.2.0.exe', size: 0, sha512: 'abc',
      publishedAt: 'yesterday',
    };
    for (const [k, v] of Object.entries(cases)) assert.throws(signed({ ...good, [k]: v }), invalid, k);
    for (const file of ['MNH-PACS-Setup-1.2.0.exe', 'MNH-Mloganzila%20PACS-Setup-1.2.0.exe', 'mnh-mloganzila pacs-setup-1.2.0.exe', 'MNH-Mloganzila PACS-Setup-1.2.0.exe?x=1', 'MNH-Mloganzila PACS-Setup-1.2.0.exe/../x', 'evil.exe', 'MNH-Mloganzila PACS-Setup-1.3.0.exe', 'C:\\evil.exe', 'http://evil/x.exe']) {
      assert.throws(signed({ ...good, file }), invalid, file);
    }
    for (const size of [-1, 1.5, MAX_INSTALLER_BYTES + 1, '6000', null, Number.MAX_SAFE_INTEGER + 2]) assert.throws(signed({ ...good, size }), invalid, String(size));
    for (const sha512 of ['', 'G'.repeat(128), 'a'.repeat(127), 'A'.repeat(128), 5]) assert.throws(signed({ ...good, sha512 }), invalid, String(sha512));
    assert.throws(signed({ ...good, notes: 5 }), invalid);
    const { schema: _s, ...noSchema } = good; void _s;
    assert.throws(signed(noSchema), invalid);
  });
  it('strips control characters from notes and caps their length', () => {
    const m = signed({ ...good, notes: `Line\u0007 one\u001b[31m${'x'.repeat(900)}` })();
    assert.ok(m.notes && m.notes.length <= 500);
    assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(m.notes));
  });
  it('signs the same bytes for the same release', () => {
    assert.equal(publish('1.2.0', INSTALLER, 'Faster loading.'), text);
    assert.equal(signManifest(bytes, PRIV), sig); // Ed25519 is deterministic
  });
  it('will not sign with a key that is not Ed25519', () => {
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    assert.throws(() => signManifest(bytes, rsa));
  });
});

// ── The updater against a fake server ───────────────────────────────────────

let tmp: string;
before(() => { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mnh-update-')); });
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

interface Server {
  manifest?: string | null;
  signature?: string | null;
  installer?: Buffer | null;
  installerStatus?: number;
  /** Extra bytes appended to the installer body; declared length stays honest unless `declare` says otherwise. */
  declare?: number;
  fail?: boolean;
}

function setup(server: Server, over: Partial<UpdaterDeps> = {}) {
  const dir = fs.mkdtempSync(path.join(tmp, 'case-'));
  const fetched: string[] = [];
  const states: UpdateState[] = [];
  const launched: { file: string; args: string[] }[] = [];
  let quits = 0;
  let clock = 1_000_000;
  const fetcher = async (url: string, init: RequestInit): Promise<Response> => {
    fetched.push(url);
    assert.equal(init.redirect, 'error', 'redirects must not be followed');
    if (server.fail) throw new TypeError('fetch failed');
    const name = decodeURIComponent(new URL(url).pathname);
    const body = (b: Buffer | string | null | undefined, status = 200, declared?: number): Response => {
      if (b === null || b === undefined) return new Response(null, { status: 404 });
      const buf = Buffer.from(b);
      let sent = 0;
      const stream = new ReadableStream<Uint8Array>({
        pull(c) {
          if (sent >= buf.length) { c.close(); return; }
          c.enqueue(buf.subarray(sent, sent + 1000));
          sent += 1000;
        },
      });
      return new Response(status === 200 ? stream : null, { status, headers: { 'content-length': String(declared ?? buf.length) } });
    };
    if (name === '/updates/latest.json') return body(server.manifest);
    if (name === '/updates/latest.json.sig') return body(server.signature);
    if (/^\/updates\/MNH-Mloganzila PACS-Setup-[\d.]+\.exe$/.test(name)) return body(server.installer, server.installerStatus ?? 200, server.declare);
    return new Response(null, { status: 404 });
  };
  const u = new Updater({
    current: '1.1.0', publicKeyPem: PUB, origin: () => 'http://pacs.test', fetcher, stagingDir: () => path.join(dir, 'updates'), enabled: true,
    launch: (file, args) => { launched.push({ file, args }); }, quit: () => { quits++; }, onState: (s) => states.push(s), log: () => undefined,
    now: () => clock, random: () => 0.5, wait: async () => undefined, ...over,
  });
  return { u, dir, fetched, states, launched, quits: () => quits, advance: (ms: number) => { clock += ms; }, staged: () => path.join(dir, 'updates') };
}

function release(version: string, installer: Buffer = INSTALLER, notes?: string): Server {
  const m = publish(version, installer, notes);
  return { manifest: m, signature: signManifest(Buffer.from(m), PRIV), installer };
}

describe('Updater: checking', () => {
  afterEach(() => undefined);

  it('does nothing when disabled', async () => {
    const t = setup(release('1.2.0'), { enabled: false });
    assert.equal((await t.u.check()).status, 'disabled');
    assert.equal(t.fetched.length, 0);
  });
  it('reports a missing server address', async () => {
    const t = setup(release('1.2.0'), { origin: () => null });
    const s = await t.u.check();
    assert.deepEqual([s.status, s.error], ['error', 'not-configured']);
  });
  it('says when nothing is published, which is not the same as being up to date', async () => {
    const t = setup({ manifest: null });
    const s = await t.u.check();
    assert.equal(s.status, 'current');
    assert.equal(s.unpublished, true);
    assert.equal(s.error, undefined);
    const same = setup(release('1.1.0'));
    assert.equal((await same.u.check()).unpublished, undefined);
  });
  it('checks within two minutes of starting, then about every half hour', async (ctx) => {
    ctx.mock.timers.enable({ apis: ['setTimeout'] });
    const t = setup({ manifest: null }, { random: () => 0.999 });
    const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setImmediate(r)); };
    t.u.start();
    ctx.mock.timers.tick(2 * 60_000);
    await settle();
    assert.equal(t.fetched.length, 1);
    t.advance(35 * 60_000);
    ctx.mock.timers.tick(35 * 60_000);
    await settle();
    assert.equal(t.fetched.length, 2);
    t.u.stop();
  });
  it('is up to date when the published version is the same or older, and fetches no installer', async () => {
    for (const v of ['1.1.0', '1.0.9', '0.9.0']) {
      const t = setup(release(v));
      assert.equal((await t.u.check()).status, 'current', v);
      assert.ok(!t.fetched.some((u) => u.endsWith('.exe')), v);
    }
  });
  it('downloads, verifies and stages a newer release', async () => {
    const t = setup(release('1.2.0', INSTALLER, 'Notes here.'));
    const s = await t.u.check();
    assert.equal(s.status, 'ready');
    assert.equal(s.version, '1.2.0');
    assert.equal(s.notes, 'Notes here.');
    const file = path.join(t.staged(), 'MNH-Mloganzila PACS-Setup-1.2.0.exe');
    assert.ok(fs.readFileSync(file).equals(INSTALLER));
    assert.equal(hashFile(file), sha(INSTALLER));
    assert.deepEqual(fs.readdirSync(t.staged()), ['MNH-Mloganzila PACS-Setup-1.2.0.exe']);
    assert.ok(t.fetched.includes('http://pacs.test/updates/MNH-Mloganzila%20PACS-Setup-1.2.0.exe'));
  });
  it('reports progress that only moves forward and ends ready', async () => {
    const t = setup(release('1.2.0'));
    await t.u.check();
    const p = t.states.filter((s) => s.status === 'downloading').map((s) => s.progress ?? -1);
    assert.ok(p.length > 2);
    assert.deepEqual(p, [...p].sort((a, b) => a - b));
    assert.ok(p.every((x) => x >= 0 && x <= 1));
    assert.equal(t.states.at(-1)?.status, 'ready');
  });
  it('only asks the server once while a check is running, and not again within seconds', async () => {
    const t = setup(release('1.2.0'));
    const [a, b] = await Promise.all([t.u.check(), t.u.check()]);
    assert.equal(a, b);
    const n = t.fetched.length;
    await t.u.check();
    assert.equal(t.fetched.length, n);
    t.advance(6_000);
    await t.u.check();
    assert.ok(t.fetched.length > n);
  });
  it('reuses an installer that was already downloaded and still matches', async () => {
    const t = setup(release('1.2.0'));
    await t.u.check();
    const t2 = setup(release('1.2.0'), { stagingDir: () => t.staged() });
    await t2.u.check();
    assert.ok(!t2.fetched.some((u) => u.endsWith('.exe')));
    assert.equal(t2.u.snapshot.status, 'ready');
  });
  it('clears older installers and unfinished downloads', async () => {
    const t = setup(release('1.2.0'));
    fs.mkdirSync(t.staged(), { recursive: true });
    fs.writeFileSync(path.join(t.staged(), 'MNH-Mloganzila PACS-Setup-1.0.5.exe'), 'old');
    fs.writeFileSync(path.join(t.staged(), 'MNH-Mloganzila PACS-Setup-1.2.0.exe.part'), 'half');
    await t.u.check();
    assert.deepEqual(fs.readdirSync(t.staged()), ['MNH-Mloganzila PACS-Setup-1.2.0.exe']);
  });
  it('keeps a ready update when a later check cannot reach the server', async () => {
    const server = release('1.2.0');
    const t = setup(server);
    await t.u.check();
    server.fail = true;
    t.advance(10_000);
    const s = await t.u.check();
    assert.equal(s.status, 'ready');
    assert.equal(s.version, '1.2.0');
  });
  it('moves on to a newer release when one appears after a ready one', async () => {
    const server = release('1.2.0');
    const t = setup(server);
    await t.u.check();
    Object.assign(server, release('1.3.0', Buffer.concat([INSTALLER, Buffer.from('more')])));
    t.advance(10_000);
    const s = await t.u.check();
    assert.equal(s.version, '1.3.0');
    assert.deepEqual(fs.readdirSync(t.staged()), ['MNH-Mloganzila PACS-Setup-1.3.0.exe']);
  });
});

describe('Updater: untrusted server', () => {
  const code = async (server: Server, over: Partial<UpdaterDeps> = {}) => {
    const t = setup(server, over);
    const s = await t.u.check();
    return { s, t };
  };

  it('refuses a manifest that has no signature file', async () => {
    const { s, t } = await code({ ...release('1.2.0'), signature: null });
    assert.deepEqual([s.status, s.error], ['error', 'signature']);
    assert.ok(!t.fetched.some((u) => u.endsWith('.exe')));
  });
  it('refuses a manifest signed by someone else, and never downloads its installer', async () => {
    const evil = publish('9.9.9');
    const { s, t } = await code({ manifest: evil, signature: signManifest(Buffer.from(evil), OTHER_PRIV), installer: INSTALLER });
    assert.equal(s.error, 'signature');
    assert.ok(!t.fetched.some((u) => u.endsWith('.exe')));
  });
  it('refuses a genuine signature over a different manifest (a swapped installer description)', async () => {
    const genuine = release('1.2.0');
    const swapped = publish('1.2.0', Buffer.from('malware'));
    const { s } = await code({ ...genuine, manifest: swapped });
    assert.equal(s.error, 'signature');
  });
  it('refuses an installer whose bytes do not match the signed checksum, and keeps nothing', async () => {
    const tampered = Buffer.from(INSTALLER);
    tampered[100] ^= 0xff;
    const { s, t } = await code({ ...release('1.2.0'), installer: tampered });
    assert.deepEqual([s.status, s.error], ['error', 'hash']);
    assert.deepEqual(fs.existsSync(t.staged()) ? fs.readdirSync(t.staged()) : [], []);
  });
  it('refuses an installer longer than announced', async () => {
    const { s, t } = await code({ ...release('1.2.0'), installer: Buffer.concat([INSTALLER, Buffer.alloc(3000)]) });
    assert.equal(s.error, 'too-large');
    assert.deepEqual(fs.existsSync(t.staged()) ? fs.readdirSync(t.staged()) : [], []);
  });
  it('refuses an installer that claims to be longer than announced before downloading it', async () => {
    const { s } = await code({ ...release('1.2.0'), declare: INSTALLER.length + 1 });
    assert.equal(s.error, 'too-large');
  });
  it('refuses a truncated installer', async () => {
    const { s, t } = await code({ ...release('1.2.0'), installer: INSTALLER.subarray(0, 4000) });
    assert.notEqual(s.status, 'ready');
    assert.ok(['network', 'hash'].includes(s.error ?? ''));
    assert.deepEqual(fs.existsSync(t.staged()) ? fs.readdirSync(t.staged()) : [], []);
  });
  it('treats server errors, a missing installer and a failing network as a network problem', async () => {
    assert.equal((await code({ ...release('1.2.0'), installerStatus: 500 })).s.error, 'network');
    assert.equal((await code({ ...release('1.2.0'), installer: null })).s.error, 'network');
    assert.equal((await code({ fail: true })).s.error, 'network');
  });
  it('cannot be redirected: the request refuses redirects (asserted on every call)', async () => {
    const { s } = await code(release('1.2.0'));
    assert.equal(s.status, 'ready');
  });
  it('refuses a replayed older release even when it is genuinely signed', async () => {
    const { s, t } = await code(release('1.0.0'));
    assert.equal(s.status, 'current');
    assert.ok(!t.fetched.some((u) => u.endsWith('.exe')));
  });
});

describe('Updater: installing', () => {
  const launchError = (e: unknown) => e instanceof UpdateError && e.code === 'launch';

  it('starts the verified installer silently with a restart, then quits', async () => {
    const t = setup(release('1.2.0'));
    await t.u.check();
    await t.u.install();
    assert.equal(t.launched.length, 1);
    assert.equal(path.basename(t.launched[0].file), 'MNH-Mloganzila PACS-Setup-1.2.0.exe');
    assert.deepEqual(t.launched[0].args, ['--updated', '/S', '--force-run']);
    assert.equal(t.quits(), 1);
  });
  it('says it is installing, and waits, before the application closes', async () => {
    let go = (): void => undefined;
    const t = setup(release('1.2.0'), { wait: () => new Promise<void>((done) => { go = done; }) });
    await t.u.check();
    const running = t.u.install();
    assert.equal(t.u.snapshot.status, 'installing');
    assert.equal(t.u.snapshot.version, '1.2.0');
    assert.equal(t.launched.length, 0);
    await assert.rejects(t.u.install(), launchError);
    t.advance(60_000);
    assert.equal((await t.u.check()).status, 'installing'); // a check must not disturb it
    go();
    await running;
    assert.equal(t.launched.length, 1);
  });
  it('refuses to install twice', async () => {
    const t = setup(release('1.2.0'));
    await t.u.check();
    await t.u.install();
    await assert.rejects(t.u.install(), UpdateError);
    assert.equal(t.launched.length, 1);
  });
  it('has nothing to install before an update is ready', async () => {
    const t = setup(release('1.2.0'));
    await assert.rejects(t.u.install(), launchError);
    assert.equal(t.launched.length, 0);
  });
  it('does not close an open image viewer', async () => {
    let viewer = true;
    const t = setup(release('1.2.0'), { viewerOpen: () => viewer });
    await t.u.check();
    await assert.rejects(t.u.install(), launchError);
    assert.equal(t.launched.length, 0);
    assert.equal(t.quits(), 0);
    assert.equal(t.u.snapshot.status, 'ready');
    viewer = false;
    await t.u.install();
    assert.equal(t.launched.length, 1);
  });
  it('does not run an installer that was replaced after it was verified', async () => {
    const t = setup(release('1.2.0'));
    await t.u.check();
    fs.writeFileSync(path.join(t.staged(), 'MNH-Mloganzila PACS-Setup-1.2.0.exe'), Buffer.from('replaced by something else'));
    await assert.rejects(t.u.install(), (e: unknown) => e instanceof UpdateError && e.code === 'hash');
    assert.equal(t.launched.length, 0);
    assert.equal(t.quits(), 0);
    assert.equal(t.u.snapshot.status, 'error');
  });
  it('does not run an installer that was deleted', async () => {
    const t = setup(release('1.2.0'));
    await t.u.check();
    fs.rmSync(path.join(t.staged(), 'MNH-Mloganzila PACS-Setup-1.2.0.exe'));
    await assert.rejects(t.u.install(), UpdateError);
    assert.equal(t.launched.length, 0);
  });
  it('reports a failed launch and does not quit', async () => {
    const t = setup(release('1.2.0'), { launch: () => { throw new Error('spawn failed'); } });
    await t.u.check();
    await assert.rejects(t.u.install(), launchError);
    assert.equal(t.quits(), 0);
    assert.equal(t.u.snapshot.status, 'ready');
  });
  it('does not start an installer it cannot record the attempt for', async () => {
    const t = setup(release('1.2.0'));
    await t.u.check();
    fs.mkdirSync(path.join(t.staged(), 'install-attempted'));
    await assert.rejects(t.u.install(), (e: unknown) => e instanceof UpdateError && e.code === 'disk');
    assert.equal(t.launched.length, 0);
  });
});

describe('Updater: at start-up', () => {
  /** The same computer opened again: same staging folder, still the old version. */
  const reopen = (first: ReturnType<typeof setup>, server: Server, over: Partial<UpdaterDeps> = {}) =>
    setup(server, { stagingDir: first.staged, ...over });

  it('downloads and installs a newer release, saying so while it does', async () => {
    const t = setup(release('1.2.0'));
    await t.u.updateOnOpen();
    assert.equal(t.launched.length, 1);
    assert.equal(t.quits(), 1);
    const downloading = t.states.filter((s) => s.status === 'downloading');
    assert.ok(downloading.length > 0 && downloading.every((s) => s.onOpen === true));
    assert.equal(t.states.filter((s) => s.status === 'installing').length, 1);
  });
  it('installs what was already downloaded in an earlier run', async () => {
    const first = setup(release('1.2.0'));
    await first.u.check();
    const next = reopen(first, release('1.2.0'));
    await next.u.updateOnOpen();
    assert.equal(next.launched.length, 1);
    assert.equal(next.fetched.filter((u) => u.endsWith('.exe')).length, 0);
  });
  it('does not try again by itself when an install did not take, but still offers it', async () => {
    const first = setup(release('1.2.0'));
    await first.u.updateOnOpen();
    const next = reopen(first, release('1.2.0'));
    await next.u.updateOnOpen();
    assert.equal(next.launched.length, 0);
    assert.equal(next.quits(), 0);
    assert.equal(next.u.snapshot.status, 'ready');
    assert.equal(next.u.snapshot.onOpen, undefined);
    await next.u.install();
    assert.equal(next.launched.length, 1);
  });
  it('tries a release published after one that did not take', async () => {
    const first = setup(release('1.2.0'));
    await first.u.updateOnOpen();
    const next = reopen(first, release('1.3.0'));
    await next.u.updateOnOpen();
    assert.equal(next.launched.length, 1);
    assert.equal(path.basename(next.launched[0].file), 'MNH-Mloganzila PACS-Setup-1.3.0.exe');
  });
  it('installs nothing that the server no longer offers, or that cannot be checked', async () => {
    const first = setup(release('1.2.0'));
    await first.u.check();
    for (const server of [{ ...release('1.2.0'), manifest: null }, { ...release('1.2.0'), fail: true }]) {
      const next = reopen(first, server);
      await next.u.updateOnOpen();
      assert.equal(next.launched.length, 0);
      assert.equal(next.quits(), 0);
      assert.equal(next.u.snapshot.onOpen, undefined);
    }
  });
  it('lets the user carry on: the download goes on and nothing restarts', async () => {
    const holder: { u?: Updater } = {};
    const t = setup(release('1.2.0'), { onState: (s) => { if (s.status === 'downloading') holder.u?.postpone(); } });
    holder.u = t.u;
    await t.u.updateOnOpen();
    assert.equal(t.u.snapshot.status, 'ready');
    assert.equal(t.u.snapshot.onOpen, undefined);
    assert.equal(t.launched.length, 0);
  });
  it('does nothing when updates are off or no server is set', async () => {
    for (const over of [{ enabled: false }, { origin: () => null }]) {
      const t = setup(release('1.2.0'), over);
      await t.u.updateOnOpen();
      assert.equal(t.fetched.length, 0);
    }
  });
});

describe('Updater: scheduling', () => {
  it('starts and stops without leaving a timer behind', () => {
    const t = setup(release('1.2.0'));
    t.u.start();
    t.u.start();
    t.u.stop();
    const off = setup(release('1.2.0'), { enabled: false });
    off.u.start();
    off.u.stop();
  });
});
