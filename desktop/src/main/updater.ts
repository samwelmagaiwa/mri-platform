import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { UpdateErrorCode, UpdateState } from '../shared/update-types';
import type { FetchLike } from './session';
import { compareVersions, MAX_MANIFEST_BYTES, UpdateError, verifyManifest, type UpdateManifest } from './update-manifest';

/** Where the publisher puts a release, relative to the server address. */
export const UPDATES_PATH = '/updates/';
const MANIFEST_NAME = 'latest.json';
const SIGNATURE_NAME = 'latest.json.sig';

const REQUEST_TIMEOUT_MS = 20_000;
/** A download may take long on a busy network, but not forever without a byte arriving. */
const STALL_TIMEOUT_MS = 60_000;
/** Manual checks closer together than this return the last answer instead of asking the server again. */
const MIN_RECHECK_MS = 5_000;
const FIRST_CHECK_MIN_MS = 10_000;
const FIRST_CHECK_SPREAD_MS = 110_000;
const CHECK_EVERY_MS = 30 * 60_000;
const CHECK_SPREAD_MS = 5 * 60_000;
const HASH_CHUNK = 1024 * 1024;
const INSTALLER_ARGS = ['--updated', '/S', '--force-run'];
/** How long "installing" is on screen before the application closes to let the installer work. */
export const INSTALL_NOTICE_MS = 3_000;
/** Records the release an install was started for, so that one that did not take is not started again by itself. */
const ATTEMPT_NAME = 'install-attempted';

export interface UpdaterDeps {
  /** The version that is running. */
  current: string;
  publicKeyPem: string;
  /** The PACS server origin, or null when none is configured. */
  origin: () => string | null;
  fetcher: FetchLike;
  /** Where downloaded installers are kept (created on demand, private to the user). */
  stagingDir: () => string;
  /** False in development builds and when switched off: the updater then only reports `disabled`. */
  enabled: boolean;
  /** True while an image viewer window is open, which a restart would close. */
  viewerOpen?: () => boolean;
  /** Starts the installer so that it outlives this process. */
  launch: (installer: string, args: string[]) => void;
  quit: () => void;
  onState: (state: UpdateState) => void;
  log: (level: 'info' | 'warn' | 'error', message: string) => void;
  now?: () => number;
  random?: () => number;
  wait?: (ms: number) => Promise<void>;
}

/** Hex SHA-512 of a file, read in chunks so a big installer never sits in memory. */
export function hashFile(file: string): string {
  const hash = crypto.createHash('sha512');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(HASH_CHUNK);
    for (;;) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

const sameHash = (a: string, b: string): boolean => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

const attemptStamp = (m: UpdateManifest): string => `${m.version} ${m.sha512}`;

/**
 * Looks for a newer release on the PACS server, downloads it in the background and installs it when the user agrees, or
 * at the next start. Nothing from the server is trusted until its signature checks out (see
 * update-manifest.ts); the installer is only ever run after its SHA-512, taken from the signed manifest, matches.
 */
export class Updater {
  private state: UpdateState;
  private inflight: Promise<UpdateState> | null = null;
  private ready: { file: string; manifest: UpdateManifest } | null = null;
  private launched = false;
  private installing = false;
  private opening = false;
  private timer: NodeJS.Timeout | null = null;
  private lastFinished = 0;

  constructor(private readonly deps: UpdaterDeps) {
    this.state = { status: deps.enabled ? 'idle' : 'disabled', current: deps.current };
  }

  private now(): number { return (this.deps.now ?? Date.now)(); }
  private random(): number { return (this.deps.random ?? Math.random)(); }
  private wait(ms: number): Promise<void> {
    return (this.deps.wait ?? ((d: number) => new Promise<void>((done) => { setTimeout(done, d); })))(ms);
  }

  get snapshot(): UpdateState { return this.state; }

  private set(patch: Partial<UpdateState> & Pick<UpdateState, 'status'>): void {
    const { current } = this.state;
    this.state = { current, ...patch, ...(this.opening ? { onOpen: true } : {}) };
    this.deps.onState(this.state);
  }

  // ── Scheduling ────────────────────────────────────────────────────────────
  /**
   * Checks within two minutes of start-up (spread out, so many computers opening at 08:00 do not all hit the server at
   * once) and then about every half hour. A check is two small files.
   */
  start(): void {
    if (!this.deps.enabled || this.timer) return;
    const arm = (delay: number): void => {
      this.timer = setTimeout(() => {
        void this.check().finally(() => arm(CHECK_EVERY_MS + this.random() * CHECK_SPREAD_MS));
      }, delay);
      this.timer.unref();
    };
    arm(FIRST_CHECK_MIN_MS + this.random() * FIRST_CHECK_SPREAD_MS);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // ── At start-up ───────────────────────────────────────────────────────────
  /**
   * A newer release is installed as soon as the application opens (downloading it first if need be), so that a computer
   * that was closed, or whose reader chose Later, comes up to date. Only a release the server still offers is
   * installed, so withdrawing one works. Each release is tried once: if it did not take, the application opens as usual.
   */
  async updateOnOpen(): Promise<void> {
    if (!this.deps.enabled || !this.deps.origin()) return;
    this.opening = true;
    await this.check();
    const ready = this.ready;
    if (!this.opening || this.state.status !== 'ready' || !ready || this.attempted(ready.manifest)) {
      this.postpone();
      return;
    }
    this.opening = false;
    await this.install().catch((e: unknown) => this.deps.log('warn', `update at start-up not started: ${e instanceof UpdateError ? e.code : 'error'}`));
  }

  /** Stops waiting at start-up: the download goes on, and the update is offered once it is ready. */
  postpone(): void {
    if (!this.opening) return;
    this.opening = false;
    const { onOpen: _, ...state } = this.state;
    this.state = state;
    this.deps.onState(this.state);
  }

  // ── Checking and downloading ──────────────────────────────────────────────
  check(): Promise<UpdateState> {
    if (!this.deps.enabled || this.installing) return Promise.resolve(this.state);
    if (this.inflight) return this.inflight;
    if (this.state.status !== 'error' && this.now() - this.lastFinished < MIN_RECHECK_MS) return Promise.resolve(this.state);
    this.inflight = this.run().finally(() => { this.inflight = null; this.lastFinished = this.now(); });
    return this.inflight;
  }

  private async run(): Promise<UpdateState> {
    const keep = this.state.status === 'ready' ? this.state : null;
    if (!keep) this.set({ status: 'checking' });
    try {
      const origin = this.deps.origin();
      if (!origin) throw new UpdateError('not-configured');
      const manifest = await this.fetchManifest(origin);
      if (this.installing) return this.state; // the staged files are spoken for
      if (!manifest) {
        this.set({ status: keep ? 'ready' : 'current', ...(keep ? { version: keep.version, notes: keep.notes } : { unpublished: true }), checkedAt: this.now() });
        return this.state;
      }
      if (compareVersions(manifest.version, this.deps.current) <= 0) {
        this.ready = null;
        this.set({ status: 'current', checkedAt: this.now() });
        return this.state;
      }
      if (keep && this.ready?.manifest.version === manifest.version && this.ready.manifest.sha512 === manifest.sha512) {
        this.set({ status: 'ready', version: manifest.version, notes: manifest.notes, checkedAt: this.now() });
        return this.state;
      }
      this.ready = null;
      this.set({ status: 'downloading', version: manifest.version, notes: manifest.notes, progress: 0 });
      const file = await this.download(origin, manifest);
      this.ready = { file, manifest };
      this.deps.log('info', `update ${manifest.version} downloaded and verified`);
      this.set({ status: 'ready', version: manifest.version, notes: manifest.notes, checkedAt: this.now() });
    } catch (e) {
      if (this.installing) return this.state;
      const code: UpdateErrorCode = e instanceof UpdateError ? e.code : 'network';
      this.deps.log(code === 'network' ? 'info' : 'warn', `update check failed: ${code}${e instanceof UpdateError && e.message !== e.code ? ` (${e.message})` : ''}`);
      if (keep) this.set({ status: 'ready', version: keep.version, notes: keep.notes, checkedAt: this.now() });
      else this.set({ status: 'error', error: code, checkedAt: this.now() });
    }
    return this.state;
  }

  private async get(url: string, maxBytes: number, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response | null> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await this.deps.fetcher(url, { method: 'GET', redirect: 'error', signal: ctl.signal, headers: { accept: '*/*' } });
      if (res.status === 404) { await res.body?.cancel(); return null; }
      if (res.status !== 200) { await res.body?.cancel(); throw new UpdateError('network', `HTTP ${res.status}`); }
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) { await res.body?.cancel(); throw new UpdateError('too-large'); }
      return res;
    } catch (e) {
      if (e instanceof UpdateError) throw e;
      throw new UpdateError('network');
    } finally {
      clearTimeout(timer);
    }
  }

  private async readBounded(res: Response, maxBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      const reader = res.body?.getReader();
      if (!reader) throw new UpdateError('network');
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { await reader.cancel(); throw new UpdateError('too-large'); }
        chunks.push(Buffer.from(value));
      }
    } catch (e) {
      if (e instanceof UpdateError) throw e;
      throw new UpdateError('network');
    }
    return Buffer.concat(chunks);
  }

  /** The verified manifest, or null when the server has none (no update published). */
  private async fetchManifest(origin: string): Promise<UpdateManifest | null> {
    const base = new URL(UPDATES_PATH, origin);
    const manifestRes = await this.get(new URL(MANIFEST_NAME, base).href, MAX_MANIFEST_BYTES);
    if (!manifestRes) return null;
    const manifest = await this.readBounded(manifestRes, MAX_MANIFEST_BYTES);
    const sigRes = await this.get(new URL(SIGNATURE_NAME, base).href, 512);
    if (!sigRes) throw new UpdateError('signature', 'unsigned');
    const signature = (await this.readBounded(sigRes, 512)).toString('utf8');
    return verifyManifest(manifest, signature, this.deps.publicKeyPem);
  }

  private stage(): string {
    const dir = this.deps.stagingDir();
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    } catch {
      throw new UpdateError('disk');
    }
    return dir;
  }

  /** Removes earlier installers and unfinished downloads: every file except `keep` and the record of the last attempt. */
  private tidy(dir: string, keep: string): void {
    try {
      for (const name of fs.readdirSync(dir)) if (name !== keep && name !== ATTEMPT_NAME) fs.rmSync(path.join(dir, name), { force: true, recursive: true });
    } catch { /* tidying is best effort */ }
  }

  private matches(file: string, m: UpdateManifest): boolean {
    try {
      const st = fs.statSync(file);
      return st.isFile() && st.size === m.size && sameHash(hashFile(file), m.sha512);
    } catch {
      return false;
    }
  }

  private async download(origin: string, m: UpdateManifest): Promise<string> {
    const dir = this.stage();
    const final = path.join(dir, m.file);
    if (this.matches(final, m)) { this.tidy(dir, m.file); return final; }
    this.tidy(dir, '');
    const part = `${final}.part`;
    const url = new URL(m.file, new URL(UPDATES_PATH, origin)).href;
    const res = await this.get(url, m.size, STALL_TIMEOUT_MS);
    if (!res) throw new UpdateError('network', 'installer missing');
    const hash = crypto.createHash('sha512');
    let received = 0;
    let lastPct = -1;
    let fh: fs.promises.FileHandle | null = null;
    try {
      fh = await fs.promises.open(part, 'wx', 0o600);
      const reader = res.body?.getReader();
      if (!reader) throw new UpdateError('network');
      let stall: NodeJS.Timeout | null = null;
      const armStall = (): void => { if (stall) clearTimeout(stall); stall = setTimeout(() => { void reader.cancel(); }, STALL_TIMEOUT_MS); };
      armStall();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          armStall();
          received += value.byteLength;
          if (received > m.size) { await reader.cancel(); throw new UpdateError('too-large'); }
          hash.update(value);
          await fh.write(value);
          const pct = Math.floor((received / m.size) * 100);
          if (pct !== lastPct) { lastPct = pct; this.set({ status: 'downloading', version: m.version, notes: m.notes, progress: received / m.size }); }
        }
      } finally {
        if (stall) clearTimeout(stall);
      }
      await fh.close();
      fh = null;
      if (received !== m.size) throw new UpdateError('network', 'incomplete download');
      if (!sameHash(hash.digest('hex'), m.sha512)) throw new UpdateError('hash');
      fs.renameSync(part, final);
      return final;
    } catch (e) {
      if (fh) await fh.close().catch(() => undefined);
      fs.rmSync(part, { force: true });
      if (e instanceof UpdateError) throw e;
      if ((e as NodeJS.ErrnoException)?.code && (e as NodeJS.ErrnoException).code !== 'ECONNRESET') throw new UpdateError('disk');
      throw new UpdateError('network');
    }
  }

  // ── Installing ────────────────────────────────────────────────────────────
  /**
   * Says that the update is being installed, then starts the installer, which closes this application, installs
   * silently and starts the new version.
   */
  async install(): Promise<void> {
    const ready = this.ready;
    if (this.launched || this.installing || this.state.status !== 'ready' || !ready) throw new UpdateError('launch', 'nothing to install');
    const { version, notes } = ready.manifest;
    this.installing = true;
    this.set({ status: 'installing', version, notes });
    await this.wait(INSTALL_NOTICE_MS);
    try {
      this.launchInstaller(ready);
    } catch (e) {
      this.installing = false;
      if (e instanceof UpdateError && e.code === 'hash') {
        this.ready = null;
        this.set({ status: 'error', error: 'hash', checkedAt: this.now() });
      } else {
        this.set({ status: 'ready', version, notes, checkedAt: this.now() });
      }
      throw e;
    }
  }

  private launchInstaller({ file, manifest }: { file: string; manifest: UpdateManifest }): void {
    if (this.deps.viewerOpen?.()) throw new UpdateError('launch', 'viewer open');
    // The file sits in a folder the user can write to: check it again right before it is run.
    if (!this.matches(file, manifest)) throw new UpdateError('hash');
    if (compareVersions(manifest.version, this.deps.current) <= 0) throw new UpdateError('launch', 'not newer');
    // Before starting it: an install that fails must not be started again at every start-up.
    try {
      fs.writeFileSync(path.join(this.stage(), ATTEMPT_NAME), attemptStamp(manifest), { mode: 0o600 });
    } catch {
      throw new UpdateError('disk');
    }
    try {
      this.deps.launch(file, INSTALLER_ARGS);
    } catch {
      throw new UpdateError('launch');
    }
    this.launched = true;
    this.deps.log('info', `installing update ${manifest.version}`);
    this.deps.quit();
  }

  private attempted(manifest: UpdateManifest): boolean {
    try {
      return fs.readFileSync(path.join(this.deps.stagingDir(), ATTEMPT_NAME), 'utf8') === attemptStamp(manifest);
    } catch {
      return false;
    }
  }
}
