/**
 * The renderer's only way to the PACS server: `app://pacsplus/api/v1/…` requests are forwarded here
 * to the configured server origin. The proxy owns authentication (bearer token, refresh, redaction),
 * strips cookies and routing headers in both directions, never follows redirects and caps body size.
 */
import { filterRequestHeaders, filterResponseHeaders, validateApiRequest } from './security';
import type { FetchLike, SessionVault } from './session';

export const MAX_REQUEST_BYTES = 64 * 1024 * 1024;
const HEADER_TIMEOUT_MS = 60_000;
/** Sign-in, refresh and sign-out are small requests: an unreachable server must not keep the login form waiting for a minute. */
const AUTH_TIMEOUT_MS = 15_000;

const LOGIN = '/api/v1/auth/login';
const REFRESH = '/api/v1/auth/refresh';
const LOGOUT = '/api/v1/auth/logout';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

export interface ProxyDeps {
  vault: SessionVault;
  origin: () => string | null;
  fetcher: FetchLike;
  /** Overrides for tests. */
  headerTimeoutMs?: number;
  authTimeoutMs?: number;
}

/** Builds the request handler. Pure with respect to Electron: the network is injected. */
export function createApiProxy(deps: ProxyDeps): (req: Request) => Promise<Response> {
  const { vault } = deps;

  async function forward(method: string, target: string, headers: [string, string][], body: ArrayBuffer | undefined, token: string | null, timeoutMs: number): Promise<Response> {
    const h = new Headers(headers);
    if (token) h.set('authorization', `Bearer ${token}`);
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      return await deps.fetcher(target, { method, headers: h, body, redirect: 'error', signal: ctl.signal });
    } finally {
      clearTimeout(timer); // only the time to the response headers is limited; large bodies may stream for longer
    }
  }

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const method = req.method.toUpperCase();
    const pathAndQuery = url.pathname + url.search;
    const bad = validateApiRequest(method, pathAndQuery);
    if (bad) return json(400, { error: bad });
    const origin = deps.origin();
    if (!origin) return json(503, { error: 'The PACS server address is not configured.' });

    const route = url.pathname;
    const isAuth = route === LOGIN || route === REFRESH || route === LOGOUT;
    const headers = filterRequestHeaders(req.headers as unknown as Iterable<[string, string]>);

    let body: ArrayBuffer | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const declared = Number(req.headers.get('content-length') ?? '0');
      if (declared > MAX_REQUEST_BYTES) return json(413, { error: 'Request too large.' });
      body = await req.arrayBuffer();
      if (body.byteLength > MAX_REQUEST_BYTES) return json(413, { error: 'Request too large.' });
    }

    // The renderer holds no refresh token: substitute the stored one.
    if ((route === REFRESH || route === LOGOUT) && body) {
      const stored = vault.refreshTokenValue();
      if (route === REFRESH && !stored) return json(401, { error: 'Not signed in.' });
      body = new TextEncoder().encode(JSON.stringify({ refreshToken: stored ?? '' })).buffer as ArrayBuffer;
    }

    const timeoutMs = isAuth ? deps.authTimeoutMs ?? AUTH_TIMEOUT_MS : deps.headerTimeoutMs ?? HEADER_TIMEOUT_MS;
    const target = origin + pathAndQuery;
    const token = route === LOGIN ? null : await vault.accessToken();

    let upstream: Response;
    try {
      upstream = await forward(method, target, headers, body, token, timeoutMs);
      if (upstream.status === 401 && !isAuth && vault.hasSession()) {
        // Access token rejected (clock skew, revoked key): one refresh attempt, then replay once.
        if (await vault.refresh()) {
          await upstream.body?.cancel();
          upstream = await forward(method, target, headers, body, await vault.accessToken(), timeoutMs);
        }
      }
    } catch {
      return json(502, { error: 'The PACS server could not be reached.' });
    }

    if (isAuth && upstream.ok && (route === LOGIN || route === REFRESH)) {
      let parsed: unknown;
      try {
        parsed = await upstream.json();
      } catch {
        return json(502, { error: 'Unexpected response from the PACS server.' });
      }
      return json(upstream.status, vault.absorb(parsed));
    }
    if (route === LOGOUT) vault.clear();

    const out = new Headers(filterResponseHeaders(upstream.headers as unknown as Iterable<[string, string]>));
    out.set('cache-control', 'no-store');
    out.set('x-content-type-options', 'nosniff');
    const noBody = method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
    return new Response(noBody ? null : upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: out });
  };
}
