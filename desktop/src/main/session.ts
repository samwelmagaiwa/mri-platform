/**
 * Holds the signed-in user's tokens inside the main process. The renderer never receives them:
 * login/refresh responses are redacted before they cross into the window, and the API proxy adds
 * the bearer header itself. Tokens live in memory only; closing the app signs the user out.
 */

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms after which the access token is no longer valid. */
  expiresAt: number;
}

/** Refresh this long before the access token actually expires. */
export const REFRESH_SKEW_MS = 30_000;
const DEFAULT_TTL_S = 15 * 60;
const MAX_TTL_S = 24 * 60 * 60;

export interface SessionDeps {
  origin: () => string | null;
  fetcher: FetchLike;
  now?: () => number;
  onExpired: () => void;
}

export class SessionVault {
  private tokens: Tokens | null = null;
  private refreshing: Promise<boolean> | null = null;
  private readonly now: () => number;

  constructor(private readonly deps: SessionDeps) {
    this.now = deps.now ?? Date.now;
  }

  hasSession(): boolean {
    return this.tokens !== null;
  }

  clear(): void {
    this.tokens = null;
  }

  /**
   * Stores the tokens found in an auth response and returns the same body with the secrets blanked,
   * ready to hand to the renderer. A body without tokens is returned unchanged.
   */
  absorb(body: unknown): unknown {
    if (!body || typeof body !== 'object') return body;
    const b = body as Record<string, unknown>;
    const access = b['accessToken'];
    const refresh = b['refreshToken'];
    if (typeof access !== 'string' || !access || typeof refresh !== 'string' || !refresh) return body;
    const ttl = typeof b['expiresIn'] === 'number' && b['expiresIn'] > 0 ? Math.min(b['expiresIn'], MAX_TTL_S) : DEFAULT_TTL_S;
    this.tokens = { accessToken: access, refreshToken: refresh, expiresAt: this.now() + ttl * 1000 };
    return { ...b, accessToken: '', refreshToken: '' };
  }

  refreshTokenValue(): string | null {
    return this.tokens?.refreshToken ?? null;
  }

  /** A valid access token, refreshing first when it is about to expire. Null without a session. */
  async accessToken(): Promise<string | null> {
    if (!this.tokens) return null;
    if (this.tokens.expiresAt - this.now() <= REFRESH_SKEW_MS) await this.refresh();
    return this.tokens?.accessToken ?? null;
  }

  /**
   * Exchanges the refresh token for a new pair. Concurrent callers share one request. A refusal by
   * the server (401/403) ends the session; a network failure keeps it so the user can retry.
   */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.doRefresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async doRefresh(): Promise<boolean> {
    const current = this.tokens;
    const origin = this.deps.origin();
    if (!current || !origin) return false;
    let res: Response;
    try {
      res = await this.deps.fetcher(`${origin}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ refreshToken: current.refreshToken }),
        redirect: 'error',
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      return false; // transient: keep the session
    }
    if (res.status === 401 || res.status === 403) {
      this.expire();
      return false;
    }
    if (!res.ok) return false;
    try {
      const before = this.tokens;
      this.absorb((await res.json()) as unknown);
      if (this.tokens !== before) return true;
    } catch {
      /* unreadable body: treated as a failed refresh */
    }
    this.expire();
    return false;
  }

  private expire(): void {
    this.tokens = null;
    this.deps.onExpired();
  }
}
