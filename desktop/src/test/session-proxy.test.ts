import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { createApiProxy } from '../main/proxy';
import { REFRESH_SKEW_MS, SessionVault } from '../main/session';

interface Call { url: string; method: string; headers: Headers; body: string }

function setup(handler: (c: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  let clock = 1_000_000;
  let expired = 0;
  const fetcher = async (url: string, init: RequestInit): Promise<Response> => {
    const c: Call = { url, method: String(init.method), headers: new Headers(init.headers), body: init.body ? Buffer.from(init.body as ArrayBuffer).toString() : '' };
    calls.push(c);
    return handler(c);
  };
  const vault = new SessionVault({ origin: () => 'http://pacs.test', fetcher, now: () => clock, onExpired: () => { expired++; } });
  const proxy = createApiProxy({ vault, origin: () => 'http://pacs.test', fetcher });
  return { calls, vault, proxy, advance: (ms: number) => { clock += ms; }, expired: () => expired };
}

const authJson = (n: number, expiresIn = 900) => new Response(JSON.stringify({ accessToken: `at${n}`, refreshToken: `rt${n}`, expiresIn, username: 'u', roles: ['ADMIN'] }), { status: 200, headers: { 'content-type': 'application/json' } });
const req = (path: string, init?: RequestInit) => new Request(`app://pacsplus${path}`, init);

async function login(t: ReturnType<typeof setup>) {
  const res = await t.proxy(req('/api/v1/auth/login', { method: 'POST', body: JSON.stringify({ login: 'u', password: 'p' }), headers: { 'content-type': 'application/json' } }));
  return (await res.json()) as Record<string, unknown>;
}

describe('login', () => {
  it('stores the tokens and returns them blanked', async () => {
    const t = setup(() => authJson(1));
    const body = await login(t);
    assert.equal(body['accessToken'], '');
    assert.equal(body['refreshToken'], '');
    assert.equal(body['username'], 'u');
    assert.equal(t.vault.hasSession(), true);
    assert.equal(t.calls[0].headers.get('authorization'), null);
  });
});

describe('authenticated requests', () => {
  it('adds the bearer token and strips cookies', async () => {
    const t = setup((c) => (c.url.endsWith('/login') ? authJson(1) : new Response('[]', { headers: { 'set-cookie': 'x=y', 'content-type': 'application/json' } })));
    await login(t);
    const res = await t.proxy(req('/api/v1/studies', { headers: { cookie: 'evil=1', authorization: 'Bearer forged' } }));
    assert.equal(t.calls[1].headers.get('authorization'), 'Bearer at1');
    assert.equal(t.calls[1].headers.get('cookie'), null);
    assert.equal(res.headers.get('set-cookie'), null);
  });
  it('refuses paths outside /api/v1 and never calls upstream', async () => {
    const t = setup(() => new Response('x'));
    for (const p of ['/api/v2/x', '/api/v1/%2e%2e/x']) assert.equal((await t.proxy(req(p))).status, 400, p);
    assert.equal(t.calls.length, 0);
  });
  it('refreshes shortly before expiry, once for concurrent requests', async () => {
    let refreshes = 0;
    const t = setup((c) => {
      if (c.url.endsWith('/login')) return authJson(1, 100);
      if (c.url.endsWith('/refresh')) { refreshes++; return authJson(2); }
      return new Response('{}');
    });
    await login(t);
    t.advance(100_000 - REFRESH_SKEW_MS + 1);
    await Promise.all([t.proxy(req('/api/v1/studies')), t.proxy(req('/api/v1/studies')), t.proxy(req('/api/v1/studies'))]);
    assert.equal(refreshes, 1);
    assert.equal(t.calls.at(-1)!.headers.get('authorization'), 'Bearer at2');
    assert.equal(JSON.parse(t.calls.find((c) => c.url.endsWith('/refresh'))!.body).refreshToken, 'rt1');
  });
  it('replays once after a 401 with a fresh token', async () => {
    let n = 0;
    const t = setup((c) => {
      if (c.url.endsWith('/login')) return authJson(1);
      if (c.url.endsWith('/refresh')) return authJson(2);
      return n++ === 0 ? new Response('no', { status: 401 }) : new Response('ok', { status: 200 });
    });
    await login(t);
    const res = await t.proxy(req('/api/v1/studies/1', { method: 'PUT', body: '{"a":1}' }));
    assert.equal(res.status, 200);
    assert.equal(t.calls.at(-1)!.body, '{"a":1}');
  });
  it('ends the session when the refresh is refused', async () => {
    const t = setup((c) => (c.url.endsWith('/login') ? authJson(1) : c.url.endsWith('/refresh') ? new Response('', { status: 401 }) : new Response('no', { status: 401 })));
    await login(t);
    const res = await t.proxy(req('/api/v1/studies'));
    assert.equal(res.status, 401);
    assert.equal(t.vault.hasSession(), false);
    assert.equal(t.expired(), 1);
  });
  it('keeps the session when the server is merely unreachable', async () => {
    let down = false;
    const t = setup((c) => {
      if (c.url.endsWith('/login')) return authJson(1, 60);
      if (down) throw new Error('ECONNREFUSED');
      return new Response('{}');
    });
    await login(t);
    t.advance(120_000);
    down = true;
    const res = await t.proxy(req('/api/v1/studies'));
    assert.equal(res.status, 502);
    assert.equal(t.vault.hasSession(), true);
    assert.equal(t.expired(), 0);
  });
});

describe('logout', () => {
  it('sends the stored refresh token and clears the session', async () => {
    const t = setup((c) => (c.url.endsWith('/login') ? authJson(1) : new Response(null, { status: 204 })));
    await login(t);
    await t.proxy(req('/api/v1/auth/logout', { method: 'POST', body: '{"refreshToken":""}' }));
    assert.equal(JSON.parse(t.calls.at(-1)!.body).refreshToken, 'rt1');
    assert.equal(t.vault.hasSession(), false);
  });
  it('refresh without a session is a 401 and never reaches the server', async () => {
    const t = setup(() => new Response('x'));
    const res = await t.proxy(req('/api/v1/auth/refresh', { method: 'POST', body: '{"refreshToken":"stolen"}' }));
    assert.equal(res.status, 401);
    assert.equal(t.calls.length, 0);
  });
});

describe('an unreachable server', () => {
  const hang = (_url: string, init: RequestInit) => new Promise<Response>((_res, rej) => init.signal?.addEventListener('abort', () => rej(new Error('aborted'))));

  it('fails the sign-in at the short auth limit, not the long one', async () => {
    const vault = new SessionVault({ origin: () => 'http://pacs.test', fetcher: hang, now: () => 0, onExpired: () => undefined });
    const proxy = createApiProxy({ vault, origin: () => 'http://pacs.test', fetcher: hang, authTimeoutMs: 30, headerTimeoutMs: 60_000 });
    const started = Date.now();
    const res = await proxy(req('/api/v1/auth/login', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }));
    assert.equal(res.status, 502);
    assert.ok(Date.now() - started < 2_000);
  });

  it('keeps the long limit for ordinary requests', async () => {
    const vault = new SessionVault({ origin: () => 'http://pacs.test', fetcher: hang, now: () => 0, onExpired: () => undefined });
    const proxy = createApiProxy({ vault, origin: () => 'http://pacs.test', fetcher: hang, authTimeoutMs: 10, headerTimeoutMs: 60 });
    const started = Date.now();
    const res = await proxy(req('/api/v1/studies'));
    assert.equal(res.status, 502);
    assert.ok(Date.now() - started >= 50);
  });
});
