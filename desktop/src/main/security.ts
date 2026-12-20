/**
 * Pure, dependency-free security helpers (no Electron, no fs): every rule that decides whether a
 * URL, path, header or file name is acceptable lives here so it can be unit-tested in isolation.
 */
import * as path from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'pacsplus';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

/** Content-Security-Policy applied to every document the app protocol serves. */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
  "form-action 'none'",
].join('; ');

export type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

/** True when `url` belongs to this application (the only origin a window may show). */
export function isAppUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST;
  } catch {
    return false;
  }
}

/**
 * Validates the PACS server address typed by the user. Only a plain http(s) origin is accepted:
 * no credentials, path, query or fragment, so it can never smuggle anything into later URLs.
 */
export function normalizeServerUrl(input: string): Result<{ url: string; secure: boolean }> {
  const raw = (input ?? '').trim();
  if (!raw || raw.length > 200) return { ok: false, error: 'Enter the address of the PACS server.' };
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `http://${raw}`);
  } catch {
    return { ok: false, error: 'That is not a valid address.' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Only http:// or https:// addresses are allowed.' };
  if (u.username || u.password) return { ok: false, error: 'The address must not contain a user name or password.' };
  if (!u.hostname) return { ok: false, error: 'The address has no host name.' };
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash) {
    return { ok: false, error: 'Enter only the server address, without a path (for example http://pacs.hospital.local).' };
  }
  return { ok: true, url: u.origin, secure: u.protocol === 'https:' };
}

const ALLOWED_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const MAX_API_URL = 8192;

/**
 * Decides whether a renderer request may be forwarded to the PACS API. Returns an error text, or
 * null when it is acceptable. Only `/api/v1/…` is reachable, with no traversal tricks.
 */
export function validateApiRequest(method: string, pathAndQuery: string): string | null {
  if (!ALLOWED_METHODS.has(method.toUpperCase())) return 'Method not allowed.';
  if (pathAndQuery.length > MAX_API_URL) return 'Request too long.';
  if (!pathAndQuery.startsWith('/api/v1/')) return 'Only /api/v1/ is reachable.';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(pathAndQuery)) return 'Illegal character in the request.';
  const pathOnly = pathAndQuery.split('?', 1)[0];
  if (/%(2e|2f|5c|00)/i.test(pathOnly)) return 'Encoded path separators are not allowed.';
  if (pathOnly.split('/').some((seg) => seg === '..' || seg === '.')) return 'Path traversal is not allowed.';
  return null;
}

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
]);
const REQUEST_DROP = new Set([
  ...HOP_BY_HOP, 'host', 'cookie', 'authorization', 'origin', 'referer', 'content-length', 'forwarded', 'x-forwarded-for', 'x-forwarded-host',
  'x-forwarded-proto', 'x-real-ip', 'sec-fetch-site', 'sec-fetch-mode', 'sec-fetch-dest', 'sec-fetch-user',
]);
const RESPONSE_DROP = new Set([
  ...HOP_BY_HOP, 'set-cookie', 'set-cookie2', 'content-encoding', 'content-length', 'content-security-policy', 'strict-transport-security',
]);

/** Headers the proxy may forward upstream (credentials and routing headers are always re-derived). */
export function filterRequestHeaders(headers: Iterable<[string, string]>): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of headers) {
    const key = k.toLowerCase();
    if (REQUEST_DROP.has(key) || key.startsWith('sec-ch-')) continue;
    out.push([key, v]);
  }
  return out;
}

/** Headers of the upstream response that may reach the renderer (no cookies, no CORS or CSP of the server). */
export function filterResponseHeaders(headers: Iterable<[string, string]>): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of headers) {
    const key = k.toLowerCase();
    if (RESPONSE_DROP.has(key) || key.startsWith('access-control-')) continue;
    out.push([key, v]);
  }
  return out;
}

/** Splits a URL path into decoded segments, refusing anything that could leave its root. */
export function safeSegments(urlPath: string): string[] | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\]/.test(decoded)) return null;
  const segs = decoded.split('/').filter((s) => s !== '');
  for (const s of segs) {
    if (s === '..' || s === '.' || /^[a-z]:/i.test(s) || /[<>:"|?*]/.test(s)) return null;
  }
  return segs;
}

/** Maps a request path of the app protocol to a file below `rootDir`, or null when it would escape it. */
export function resolveStaticPath(rootDir: string, urlPath: string): string | null {
  const segs = safeSegments(urlPath);
  if (!segs) return null;
  const root = path.resolve(rootDir);
  const abs = path.resolve(root, ...segs);
  return abs === root || abs.startsWith(root + path.sep) ? abs : null;
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

/**
 * Validates a relative path the renderer wants to read or write inside a user-picked folder.
 * Returns its segments, or null when it is absolute, climbs out, or names a reserved Windows device.
 */
export function safeRelPath(rel: string, maxDepth = 12): string[] | null {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 400) return null;
  if (rel.startsWith('/') || rel.startsWith('\\') || /^[a-z]:/i.test(rel)) return null;
  const segs = safeSegments(rel.replace(/\\/g, '/'));
  if (!segs || segs.length === 0 || segs.length > maxDepth) return null;
  for (const s of segs) {
    if (s.length > 200 || /[. ]$/.test(s) || WINDOWS_RESERVED.test(s)) return null;
  }
  return segs;
}

/** A file name safe to create on Windows: no path parts, no illegal characters, no reserved names. */
export function sanitizeFileName(name: string, fallback = 'download'): string {
  const base = String(name ?? '').split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  let clean = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!clean) clean = fallback;
  if (WINDOWS_RESERVED.test(clean)) clean = `_${clean}`;
  return clean.length > 120 ? clean.slice(0, 120) : clean;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UID_RE = /^[0-9]+(\.[0-9]+){0,30}$/;
const MODES = new Set(['normal', 'compare', 'new-old', 'key-image']);

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

export interface ViewerRequestClean {
  studyIds: string[];
  mode: string;
  localHandleId?: string;
  localStudyUids?: string[];
}

/** Validates an openViewer request coming from a renderer; the result is safe to put into a URL hash. */
export function validateViewerRequest(req: unknown): Result<{ value: ViewerRequestClean }> {
  if (!req || typeof req !== 'object') return { ok: false, error: 'Invalid request.' };
  const r = req as Record<string, unknown>;
  const studyIds = Array.isArray(r['studyIds']) ? (r['studyIds'] as unknown[]) : [];
  const mode = typeof r['mode'] === 'string' ? (r['mode'] as string) : 'normal';
  if (!MODES.has(mode)) return { ok: false, error: 'Unknown viewer mode.' };
  if (studyIds.length > 8 || !studyIds.every(isUuid)) return { ok: false, error: 'Invalid study list.' };
  const handle = r['localHandleId'];
  const uids = r['localStudyUids'];
  if (handle !== undefined) {
    if (!isUuid(handle)) return { ok: false, error: 'Invalid folder handle.' };
    if (!Array.isArray(uids) || uids.length === 0 || uids.length > 16 || !uids.every((u) => typeof u === 'string' && u.length <= 64 && UID_RE.test(u))) {
      return { ok: false, error: 'Invalid local study list.' };
    }
    return { ok: true, value: { studyIds: [], mode, localHandleId: handle, localStudyUids: uids as string[] } };
  }
  if (studyIds.length === 0) return { ok: false, error: 'No study selected.' };
  return { ok: true, value: { studyIds: studyIds as string[], mode } };
}

/** `data:image/png;base64,…` only, and not absurdly large. */
export function parsePngDataUrl(url: string, maxBytes = 64 * 1024 * 1024): Buffer | null {
  const prefix = 'data:image/png;base64,';
  if (typeof url !== 'string' || !url.startsWith(prefix)) return null;
  if (url.length > maxBytes * 1.4) return null;
  const buf = Buffer.from(url.slice(prefix.length), 'base64');
  const png = [0x89, 0x50, 0x4e, 0x47];
  return buf.length > 8 && png.every((b, i) => buf[i] === b) && buf.length <= maxBytes ? buf : null;
}

export const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

export function mimeFor(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}
