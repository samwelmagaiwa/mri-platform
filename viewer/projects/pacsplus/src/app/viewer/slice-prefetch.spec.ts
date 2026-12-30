import { SlicePrefetcher, estimateImageBytes, outwardOrder } from './slice-prefetch';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `img${i}`);

/** Ports whose loads finish when the test says so, and that record what was asked for. */
function fakePorts(cached: Set<string> = new Set()) {
  const asked: string[] = [];
  const waiting = new Map<string, { resolve: () => void; reject: (e: unknown) => void }>();
  let inFlight = 0;
  let peak = 0;
  return {
    asked, cached, peak: () => peak, waiting,
    load: (id: string) => new Promise<void>((resolve, reject) => {
      asked.push(id);
      inFlight++; peak = Math.max(peak, inFlight);
      waiting.set(id, { resolve: () => { inFlight--; cached.add(id); resolve(); }, reject: (e) => { inFlight--; reject(e); } });
    }),
    isCached: (id: string) => cached.has(id),
    /** Finishes everything in flight, repeatedly, until the prefetcher has nothing left. */
    async drain(p: SlicePrefetcher, fail = false) {
      for (let i = 0; i < 1000 && (waiting.size || p.pending); i++) {
        for (const [id, w] of [...waiting]) { waiting.delete(id); if (fail) w.reject(new Error('503')); else w.resolve(); }
        await Promise.resolve(); await Promise.resolve();
      }
    },
  };
}

describe('outwardOrder', () => {
  it('starts at the slice being read and alternates outwards', () => {
    expect(outwardOrder(7, 3)).toEqual([3, 4, 2, 5, 1, 6, 0]);
    expect(outwardOrder(4, 0)).toEqual([0, 1, 2, 3]);
    expect(outwardOrder(4, 3)).toEqual([3, 2, 1, 0]);
  });

  it('visits every index exactly once', () => {
    for (const from of [0, 1, 49, 99]) expect([...outwardOrder(100, from)].sort((a, b) => a - b)).toEqual(Array.from({ length: 100 }, (_, i) => i));
  });

  it('copes with empty series and out-of-range or odd starting points', () => {
    expect(outwardOrder(0, 0)).toEqual([]);
    expect(outwardOrder(-3, 0)).toEqual([]);
    expect(outwardOrder(3, 99)).toEqual([2, 1, 0]);
    expect(outwardOrder(3, -5)).toEqual([0, 1, 2]);
    expect(outwardOrder(3, Number.NaN)).toEqual([0, 1, 2]);
  });
});

describe('estimateImageBytes', () => {
  it('multiplies rows, columns, samples and bytes per sample', () => {
    const meta = { '00280010': { Value: [512] }, '00280011': { Value: [512] }, '00280100': { Value: [16] } };
    expect(estimateImageBytes(meta)).toBe(512 * 512 * 2);
    expect(estimateImageBytes({ ...meta, '00280002': { Value: [3] }, '00280100': { Value: [8] } })).toBe(512 * 512 * 3);
  });

  it('falls back to a 512 x 512 16-bit image when the tags are missing or nonsense', () => {
    for (const meta of [undefined, {}, { '00280010': { Value: ['x'] }, '00280011': { Value: [5] }, '00280100': { Value: [16] } }, { '00280010': { Value: [-1] } }]) {
      expect(estimateImageBytes(meta)).toBe(512 * 512 * 2);
    }
  });
});

describe('SlicePrefetcher', () => {
  it('loads the series outwards from the current slice, a few at a time', async () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports, { concurrency: 3 });
    p.schedule('a', ids(10), 5);
    expect(ports.asked).toEqual(['img5', 'img6', 'img4']); // only the first three in flight
    await ports.drain(p);
    expect(ports.asked).toEqual(['img5', 'img6', 'img4', 'img7', 'img3', 'img8', 'img2', 'img9', 'img1', 'img0']);
    expect(ports.peak()).toBe(3);
    await p.whenIdle();
    expect(p.pending).toBe(0);
  });

  it('skips what is already cached', async () => {
    const ports = fakePorts(new Set(['img1', 'img2']));
    const p = new SlicePrefetcher(ports, { concurrency: 2 });
    p.schedule('a', ids(4), 0);
    await ports.drain(p);
    expect(ports.asked).toEqual(['img0', 'img3']);
  });

  it('skips images that were cached while it waited', async () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports, { concurrency: 1 });
    p.schedule('a', ids(3), 0);
    ports.cached.add('img1'); // arrived through another path, e.g. the reader scrolled there
    await ports.drain(p);
    expect(ports.asked).toEqual(['img0', 'img2']);
  });

  it('serves series in the order they were scheduled', async () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports, { concurrency: 1 });
    p.schedule('first', ['a0', 'a1'], 0);
    p.schedule('second', ['b0', 'b1'], 0);
    await ports.drain(p);
    expect(ports.asked).toEqual(['a0', 'a1', 'b0', 'b1']);
  });

  it('replaces the queue of a key that is scheduled again and cancel removes it', async () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports, { concurrency: 1 });
    p.schedule('a', ['x0', 'x1', 'x2'], 0);
    p.schedule('a', ['y0', 'y1'], 0); // the tile now shows another series
    expect(p.pending).toBe(2); // y0 is queued; x0 is already in flight and finishes on its own
    p.cancel('a');
    expect(p.pending).toBe(0);
    await ports.drain(p);
    expect(ports.asked).toEqual(['x0']);
  });

  it('stays within the byte budget, keeping the images nearest the slice being read', async () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports, { concurrency: 10, budgetBytes: 4 * 100 });
    p.schedule('a', ids(20), 10, 100);
    await ports.drain(p);
    expect(ports.asked).toEqual(['img10', 'img11', 'img9', 'img12']);
  });

  it('shares the budget between series and gives it back when a series is cancelled', async () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports, { concurrency: 1, budgetBytes: 3 * 100 });
    p.schedule('a', ['a0', 'a1'], 0, 100);
    p.schedule('b', ['b0', 'b1', 'b2'], 0, 100); // only one image of budget left
    expect(p.pending).toBe(2 /* a0 already started: a1 + b0 */);
    p.cancel('a');
    p.schedule('c', ['c0', 'c1'], 0, 100);
    await ports.drain(p);
    expect(ports.asked).toContain('c0');
    expect(ports.asked).not.toContain('b2');
  });

  it('does not prefetch absurdly large or invalid image sizes', () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports);
    for (const bytes of [0, -1, Number.NaN, 65 * 1024 * 1024]) p.schedule('a', ids(3), 0, bytes);
    expect(ports.asked).toEqual([]);
  });

  it('pauses after repeated failures instead of hammering the server, then resumes', async () => {
    jasmine.clock().install();
    try {
      let time = 1_000;
      const ports = fakePorts();
      const p = new SlicePrefetcher(ports, { concurrency: 1, failuresBeforePause: 2, pauseMs: 10_000 }, () => time);
      p.schedule('a', ids(6), 0);
      for (let i = 0; i < 2; i++) { for (const [id, w] of [...ports.waiting]) { ports.waiting.delete(id); w.reject(new Error('429')); } await Promise.resolve(); await Promise.resolve(); }
      expect(ports.asked.length).toBe(2);
      expect(p.paused).toBeTrue();
      expect(ports.waiting.size).toBe(0); // nothing new is requested while paused
      time += 10_001;
      jasmine.clock().tick(10_001);
      expect(p.paused).toBeFalse();
      expect(ports.asked.length).toBe(3);
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('doubles the pause each time and gives up after the allowed number of pauses', async () => {
    jasmine.clock().install();
    try {
      let time = 0;
      const ports = fakePorts();
      const p = new SlicePrefetcher(ports, { concurrency: 1, failuresBeforePause: 1, pauseMs: 1_000, maxPauses: 3 }, () => time);
      p.schedule('a', ids(50), 0);
      const failOne = async () => { for (const [id, w] of [...ports.waiting]) { ports.waiting.delete(id); w.reject(new Error('429')); } await Promise.resolve(); await Promise.resolve(); };
      await failOne(); // pause 1: 1 s
      time += 1_001; jasmine.clock().tick(1_001);
      await failOne(); // pause 2: 2 s
      time += 1_500; jasmine.clock().tick(1_500);
      expect(p.paused).toBeTrue(); // still inside the longer pause
      time += 600; jasmine.clock().tick(600);
      expect(p.paused).toBeFalse();
      const before = ports.asked.length;
      await failOne(); // third pause: gives up
      expect(p.paused).toBeTrue();
      time += 10 * 60_000; jasmine.clock().tick(10 * 60_000);
      expect(p.paused).toBeTrue(); // never resumes by itself
      expect(ports.asked.length).toBe(before);
      p.cancelAll(); // a new exam starts afresh
      expect(p.paused).toBeFalse();
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('a success resets the failure count', async () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports, { concurrency: 1, failuresBeforePause: 2 });
    p.schedule('a', ids(5), 0);
    const settle = async (fail: boolean) => { for (const [id, w] of [...ports.waiting]) { ports.waiting.delete(id); if (fail) w.reject(new Error('x')); else w.resolve(); } await Promise.resolve(); await Promise.resolve(); };
    await settle(true); await settle(false); await settle(true);
    expect(p.paused).toBeFalse();
  });

  it('cancelAll stops everything and ignores results that arrive afterwards', async () => {
    const ports = fakePorts();
    const p = new SlicePrefetcher(ports, { concurrency: 2, failuresBeforePause: 1 });
    p.schedule('a', ids(10), 0);
    p.cancelAll();
    expect(p.pending).toBe(0);
    for (const [id, w] of [...ports.waiting]) { ports.waiting.delete(id); w.reject(new Error('late')); }
    await Promise.resolve(); await Promise.resolve();
    expect(p.paused).toBeFalse(); // a failure from before the cancel must not pause the next exam's prefetch
    expect(ports.asked.length).toBe(2);
  });

  it('survives a loader that throws synchronously', async () => {
    const p = new SlicePrefetcher({ load: () => { throw new Error('boom'); }, isCached: () => false }, { concurrency: 1, failuresBeforePause: 100 });
    p.schedule('a', ids(3), 0);
    await p.whenIdle();
    expect(p.pending).toBe(0);
  });
});
