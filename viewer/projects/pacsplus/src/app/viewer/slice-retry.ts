/**
 * Retrying wrapper for the image loaders.
 *
 * Every slice of an exam is its own request, so a busy or throttled server (HTTP 429, 502, 503...) fails some of them
 * for a moment. Without a retry the slice stays missing for good: a reformatted (MPR / 3D) volume then never completes
 * and its progress bar stops part of the way. Transient failures are retried with a growing, jittered delay; permanent
 * ones (not found, not allowed, a corrupt frame) are reported at once.
 */

export interface LoadResult<T> {
  promise: Promise<T>;
  cancelFn?: () => void;
}

export type LoadFn<T> = (imageId: string, options?: unknown) => LoadResult<T>;

export interface RetryPolicy {
  /** Total tries, the first one included. */
  attempts: number;
  baseMs: number;
  capMs: number;
  sleep(ms: number): Promise<void>;
  /** In [0, 1); injected so tests are deterministic. */
  random(): number;
}

const DEFAULT_POLICY: RetryPolicy = {
  attempts: 10,
  baseMs: 500,
  capMs: 8000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
};

const DECODE_FAILURE = /decod|decompress|codec|pixel ?data/i;

/** The HTTP status carried by a loader failure (XMLHttpRequest, Error with `status`, or a "got status N" message). */
function statusOf(e: unknown): number | undefined {
  if (!e || typeof e !== 'object') return undefined;
  const o = e as { status?: unknown; request?: { status?: unknown }; message?: unknown };
  if (typeof o.status === 'number') return o.status;
  if (typeof o.request?.status === 'number') return o.request.status;
  const m = typeof o.message === 'string' ? /status (\d{3})/.exec(o.message) : null;
  return m ? Number(m[1]) : undefined;
}

/** Whether trying again can help: throttling, server trouble and dropped connections yes; 4xx answers and bad frames no. */
export function isTransientFailure(e: unknown): boolean {
  const status = statusOf(e);
  if (status !== undefined) return status === 0 || status === 408 || status === 425 || status === 429 || status >= 500;
  const message = e instanceof Error ? e.message : '';
  return !DECODE_FAILURE.test(message);
}

/** Delay before retry number `retry` (0 for the first retry): exponential, capped, with up to half of it shaved off at random. */
export function backoffMs(retry: number, p: Pick<RetryPolicy, 'baseMs' | 'capMs' | 'random'>): number {
  const exp = Math.min(p.capMs, p.baseMs * 2 ** Math.min(retry, 30));
  return Math.round(exp * (0.5 + p.random() / 2));
}

export function retryingLoader<T>(load: LoadFn<T>, policy: Partial<RetryPolicy> = {}): LoadFn<T> {
  const p: RetryPolicy = { ...DEFAULT_POLICY, ...policy };
  return (imageId, options) => {
    // Background work (prefetching) passes `retry: false`: it simply stops when the server turns it away.
    const attempts = (options as { retry?: unknown } | undefined)?.retry === false ? 1 : p.attempts;
    let cancelled = false;
    let current: LoadResult<T> | undefined;
    const promise = (async () => {
      for (let attempt = 0; ; attempt++) {
        current = load(imageId, options);
        try {
          return await current.promise;
        } catch (e) {
          if (cancelled || attempt + 1 >= attempts || !isTransientFailure(e)) throw e;
          await p.sleep(backoffMs(attempt, p));
          if (cancelled) throw e;
        }
      }
    })();
    return {
      promise,
      cancelFn: () => {
        cancelled = true;
        current?.cancelFn?.();
      },
    };
  };
}
