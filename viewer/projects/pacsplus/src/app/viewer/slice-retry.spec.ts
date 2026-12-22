import { LoadFn, LoadResult, backoffMs, isTransientFailure, retryingLoader } from './slice-retry';

const http = (status: number) => Object.assign(new Error('request failed'), { status });
const noWait = { sleep: () => Promise.resolve(), random: () => 0 };

/** A loader that fails with each of `failures` in turn, then succeeds. */
function flaky(failures: unknown[]): { load: LoadFn<string>; calls: () => number } {
  let calls = 0;
  const load: LoadFn<string> = () => {
    const failure = failures[calls++];
    return { promise: failure === undefined ? Promise.resolve('image') : Promise.reject(failure) };
  };
  return { load, calls: () => calls };
}

describe('isTransientFailure', () => {
  it('retries throttling, server errors and dropped connections', () => {
    for (const s of [0, 408, 425, 429, 500, 502, 503, 504]) expect(isTransientFailure(http(s))).withContext(`${s}`).toBeTrue();
  });

  it('does not retry client errors', () => {
    for (const s of [400, 401, 403, 404, 413]) expect(isTransientFailure(http(s))).withContext(`${s}`).toBeFalse();
  });

  it('reads the status from an XMLHttpRequest-like object, a nested request or a message', () => {
    expect(isTransientFailure({ status: 429 })).toBeTrue();
    expect(isTransientFailure({ request: { status: 404 } })).toBeFalse();
    expect(isTransientFailure(new Error("Couldn't retrieve /x got status 503"))).toBeTrue();
    expect(isTransientFailure(new Error("Couldn't retrieve /x got status 404"))).toBeFalse();
  });

  it('retries a failure without a status (network) but not a decode failure', () => {
    expect(isTransientFailure(new TypeError('Failed to fetch'))).toBeTrue();
    expect(isTransientFailure(new Error('Could not decode the pixel data'))).toBeFalse();
    expect(isTransientFailure(undefined)).toBeTrue();
  });
});

describe('backoffMs', () => {
  const p = { baseMs: 500, capMs: 8000 };

  it('doubles up to the cap', () => {
    const at = (n: number) => backoffMs(n, { ...p, random: () => 0.999999 });
    expect([0, 1, 2, 3, 4, 5, 20].map(at)).toEqual([500, 1000, 2000, 4000, 8000, 8000, 8000]);
  });

  it('shaves at most half off, to spread out many retries', () => {
    expect(backoffMs(2, { ...p, random: () => 0 })).toBe(1000);
    expect(backoffMs(2, { ...p, random: () => 0.5 })).toBe(1500);
  });

  it('survives an absurd retry count', () => {
    expect(backoffMs(10_000, { ...p, random: () => 0 })).toBe(4000);
  });
});

describe('retryingLoader', () => {
  it('returns the image straight away when the first try works', async () => {
    const { load, calls } = flaky([]);
    expect(await retryingLoader(load, noWait)('wadors:a').promise).toBe('image');
    expect(calls()).toBe(1);
  });

  it('retries throttled requests until they succeed', async () => {
    const { load, calls } = flaky([http(429), http(429), http(503)]);
    expect(await retryingLoader(load, noWait)('wadors:a').promise).toBe('image');
    expect(calls()).toBe(4);
  });

  it('waits a growing delay between tries', async () => {
    const waits: number[] = [];
    const { load } = flaky([http(429), http(429), http(429)]);
    await retryingLoader(load, { sleep: (ms) => { waits.push(ms); return Promise.resolve(); }, random: () => 0.999999 })('wadors:a').promise;
    expect(waits).toEqual([500, 1000, 2000]);
  });

  it('gives up after the allowed number of tries and reports the last failure', async () => {
    const { load, calls } = flaky(Array.from({ length: 20 }, () => http(429)));
    await expectAsync(retryingLoader(load, { ...noWait, attempts: 4 })('wadors:a').promise).toBeRejectedWith(jasmine.objectContaining({ status: 429 }));
    expect(calls()).toBe(4);
  });

  it('tries only once when the caller opts out of retrying (background loading)', async () => {
    const { load, calls } = flaky([http(429), http(429)]);
    await expectAsync(retryingLoader(load, noWait)('wadors:a', { retry: false }).promise).toBeRejectedWith(jasmine.objectContaining({ status: 429 }));
    expect(calls()).toBe(1);
  });

  it('does not retry a permanent failure', async () => {
    const { load, calls } = flaky([http(404)]);
    await expectAsync(retryingLoader(load, noWait)('wadors:a').promise).toBeRejectedWith(jasmine.objectContaining({ status: 404 }));
    expect(calls()).toBe(1);
  });

  it('stops retrying once cancelled and cancels the request in flight', async () => {
    const cancelled: string[] = [];
    let calls = 0;
    const load: LoadFn<string> = (id) => {
      calls++;
      const r: LoadResult<string> = { promise: Promise.reject(http(429)), cancelFn: () => cancelled.push(id) };
      return r;
    };
    let release!: () => void;
    const loader = retryingLoader(load, { sleep: () => new Promise<void>((resolve) => (release = resolve)), random: () => 0 });
    const result = loader('wadors:a');
    const settled = expectAsync(result.promise).toBeRejected();
    await Promise.resolve();
    await Promise.resolve();
    result.cancelFn?.();
    release();
    await settled;
    expect(calls).toBe(1);
    expect(cancelled).toEqual(['wadors:a']);
  });

  it('passes the image id and options to the loader', async () => {
    let seen: unknown[] = [];
    const load: LoadFn<string> = (...args) => { seen = args; return { promise: Promise.resolve('image') }; };
    await retryingLoader(load, noWait)('wadors:a', { priority: 3 }).promise;
    expect(seen).toEqual(['wadors:a', { priority: 3 }]);
  });
});
