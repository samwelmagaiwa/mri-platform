/**
 * The `app://pacsplus/` protocol. It serves three things and nothing else:
 *   /api/v1/…            → the PACS server, through the authenticating proxy
 *   /local/<handle>/…    → files of a folder the user picked (DICOM CD), read-only
 *   everything else      → the bundled Angular build (with SPA fallback to index.html)
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { HandleRegistry, resolveForRead, UserError } from './handles';
import { CSP, isUuid, mimeFor, resolveStaticPath, safeSegments } from './security';

/** Angular's content-hashed build files. Hashes are base64url, so they may hold lower case, `-` and `_`. */
const HASHED_BUNDLE = /[\\/](main|chunk|polyfills|styles)-[\w-]{8}\.(js|css)$/;

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'referrer-policy': 'no-referrer',
} as const;

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...BASE_HEADERS } });
}

export interface ProtocolDeps {
  rendererDir: string;
  handles: HandleRegistry;
  api: (req: Request) => Promise<Response>;
}

export function createAppProtocolHandler(deps: ProtocolDeps): (req: Request) => Promise<Response> {
  const { rendererDir, handles } = deps;

  async function serveStatic(pathname: string): Promise<Response> {
    let file = resolveStaticPath(rendererDir, pathname === '/' ? '/index.html' : pathname);
    if (!file) return text(400, 'Bad request');
    let st = await fs.promises.stat(file).catch(() => null);
    if (st?.isDirectory()) {
      file = path.join(file, 'index.html');
      st = await fs.promises.stat(file).catch(() => null);
    }
    // Client-side routes (no extension) fall back to the app shell; missing assets stay 404.
    if (!st && !path.extname(pathname)) {
      file = path.join(rendererDir, 'index.html');
      st = await fs.promises.stat(file).catch(() => null);
    }
    if (!st?.isFile()) return text(404, 'Not found');
    const type = mimeFor(file);
    const headers: Record<string, string> = { 'content-type': type, 'content-length': String(st.size), ...BASE_HEADERS };
    if (type.startsWith('text/html') || type.startsWith('text/javascript')) headers['content-security-policy'] = CSP; // documents and workers
    if (type.startsWith('text/html')) {
      headers['cache-control'] = 'no-cache';
    } else {
      // Only content-hashed bundles may be cached forever; the rest (workers, wasm) can change with an update.
      headers['cache-control'] = HASHED_BUNDLE.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache';
    }
    return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, { status: 200, headers });
  }

  async function serveLocal(pathname: string): Promise<Response> {
    const segs = safeSegments(pathname.slice('/local/'.length));
    if (!segs || segs.length < 2 || !isUuid(segs[0])) return text(400, 'Bad request');
    const handle = handles.get(segs[0]);
    if (!handle) return text(404, 'Not found');
    try {
      const abs = await resolveForRead(handle, segs.slice(1).join('/'));
      const st = await fs.promises.stat(abs);
      return new Response(Readable.toWeb(fs.createReadStream(abs)) as ReadableStream, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'content-length': String(st.size), 'cache-control': 'no-store', ...BASE_HEADERS },
      });
    } catch (e) {
      return e instanceof UserError ? text(404, 'Not found') : text(500, 'Error');
    }
  }

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname.startsWith('/api/')) return await deps.api(req);
      if (req.method !== 'GET' && req.method !== 'HEAD') return text(405, 'Method not allowed');
      if (url.pathname.startsWith('/local/')) return await serveLocal(url.pathname);
      return await serveStatic(url.pathname);
    } catch {
      return text(500, 'Internal error');
    }
  };
}
