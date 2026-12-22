/**
 * Background loading of the rest of a series.
 *
 * Opening an exam only fetches the slices on screen; every other slice is requested the moment the reader scrolls to
 * it, one round trip each. The prefetcher fills the cache with the remaining slices of the series that are on screen,
 * starting next to the slice being read, so scrolling (and a later MPR / 3D) finds them already there.
 *
 * It is deliberately gentle: few requests at a time, a byte budget well under the image cache size, and a pause when the
 * server keeps refusing, so it never starves what the reader is doing or hammers a throttled server.
 */

export interface PrefetchPorts {
  /** Loads one image into the image cache; rejects when it cannot. */
  load(imageId: string): Promise<unknown>;
  /** True when the image is in the cache or already on its way. */
  isCached(imageId: string): boolean;
}

export interface PrefetchLimits {
  /** Requests in flight at once. */
  concurrency: number;
  /** Most pixel data this prefetcher may ask for in total, in bytes. */
  budgetBytes: number;
  /** After this many failures in a row the prefetcher pauses. */
  failuresBeforePause: number;
  /** First pause; each further pause is twice as long. */
  pauseMs: number;
  /** After this many pauses the prefetcher gives up until it is cancelled (the next exam): the server cannot keep up with it. */
  maxPauses: number;
}

const DEFAULT_LIMITS: PrefetchLimits = {
  concurrency: 3,
  budgetBytes: 1024 * 1024 * 1024,
  failuresBeforePause: 3,
  pauseMs: 60_000,
  maxPauses: 3,
};

const DEFAULT_IMAGE_BYTES = 512 * 512 * 2;
/** Size beyond which one image is assumed to be a mistake and the series is not prefetched (a stack of such images would flood the cache). */
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

/** Indices `0..count-1` starting at `from` and alternating outwards: from, from+1, from-1, from+2, ... */
export function outwardOrder(count: number, from: number): number[] {
  if (!Number.isInteger(count) || count <= 0) return [];
  const start = Math.min(count - 1, Math.max(0, Number.isInteger(from) ? from : 0));
  const out = [start];
  for (let d = 1; out.length < count; d++) {
    if (start + d < count) out.push(start + d);
    if (start - d >= 0) out.push(start - d);
  }
  return out;
}

type DicomJson = Record<string, { Value?: unknown[] } | undefined> | undefined;

/** Pixel bytes of one image from its DICOM JSON (rows x columns x bytes per sample); 512 x 512 x 16 bit when the tags are missing. */
export function estimateImageBytes(meta: DicomJson): number {
  const num = (tag: string): number | undefined => {
    const v = meta?.[tag]?.Value?.[0];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
  };
  const rows = num('00280010');
  const cols = num('00280011');
  const bits = num('00280100');
  if (!rows || !cols || !bits) return DEFAULT_IMAGE_BYTES;
  return Math.ceil(rows * cols * (num('00280002') ?? 1) * Math.ceil(bits / 8));
}

interface Job {
  key: string;
  bytesPerImage: number;
  queue: string[];
  /** Position of the next id to take from `queue`. */
  next: number;
}

export class SlicePrefetcher {
  private readonly limits: PrefetchLimits;
  private readonly jobs: Job[] = [];
  private active = 0;
  private admittedBytes = 0;
  private failuresInARow = 0;
  private pauses = 0;
  private gaveUp = false;
  private pausedUntil = 0;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;
  private idleWaiters: (() => void)[] = [];
  /** Bumped on cancelAll so that results of requests started before it are ignored. */
  private epoch = 0;

  constructor(
    private readonly ports: PrefetchPorts,
    limits: Partial<PrefetchLimits> = {},
    private readonly now: () => number = () => Date.now(),
  ) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  /** Images still waiting to be requested. */
  get pending(): number {
    return this.jobs.reduce((n, j) => n + j.queue.length - j.next, 0);
  }

  get paused(): boolean {
    return this.gaveUp || this.now() < this.pausedUntil;
  }

  /**
   * Queues the images of one series, replacing an earlier request with the same key (a tile that changed series).
   * Images already cached are skipped, and what would exceed the byte budget is left out (the images farthest from `from`).
   */
  schedule(key: string, imageIds: readonly string[], from: number, bytesPerImage = DEFAULT_IMAGE_BYTES): void {
    this.cancel(key);
    if (!(bytesPerImage > 0) || bytesPerImage > MAX_IMAGE_BYTES) return;
    const room = Math.floor((this.limits.budgetBytes - this.admittedBytes) / bytesPerImage);
    if (room <= 0) return;
    const queue: string[] = [];
    for (const i of outwardOrder(imageIds.length, from)) {
      const id = imageIds[i];
      if (!this.ports.isCached(id)) queue.push(id);
      if (queue.length >= room) break;
    }
    if (!queue.length) return;
    this.admittedBytes += queue.length * bytesPerImage;
    this.jobs.push({ key, bytesPerImage, queue, next: 0 });
    this.pump();
  }

  cancel(key: string): void {
    const at = this.jobs.findIndex((j) => j.key === key);
    if (at < 0) return;
    const [job] = this.jobs.splice(at, 1);
    this.admittedBytes -= (job.queue.length - job.next) * job.bytesPerImage;
    this.notifyIdle();
  }

  cancelAll(): void {
    this.epoch++;
    this.jobs.length = 0;
    this.admittedBytes = 0;
    this.failuresInARow = 0;
    this.pauses = 0;
    this.gaveUp = false;
    this.pausedUntil = 0;
    if (this.resumeTimer !== null) clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
    this.notifyIdle();
  }

  /** Resolves when nothing is queued or in flight (or the prefetcher is paused with work left, so a test never hangs). */
  whenIdle(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private isIdle(): boolean {
    return this.active === 0 && (this.pending === 0 || this.paused);
  }

  private notifyIdle(): void {
    if (!this.isIdle()) return;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const w of waiters) w();
  }

  private take(): { id: string; job: Job } | null {
    for (const job of this.jobs) {
      while (job.next < job.queue.length) {
        const id = job.queue[job.next++];
        if (!this.ports.isCached(id)) return { id, job };
        this.admittedBytes -= job.bytesPerImage; // it arrived by other means: its share of the budget is free again
      }
    }
    return null;
  }

  private pump(): void {
    while (this.active < this.limits.concurrency && !this.paused) {
      const item = this.take();
      if (!item) break;
      this.start(item.id);
    }
    this.jobs.splice(0, this.jobs.length, ...this.jobs.filter((j) => j.next < j.queue.length));
    this.notifyIdle();
  }

  private start(imageId: string): void {
    const epoch = this.epoch;
    this.active++;
    let result: Promise<unknown>;
    try {
      result = this.ports.load(imageId);
    } catch (e) {
      result = Promise.reject(e);
    }
    result.then(
      () => this.finish(epoch, true),
      () => this.finish(epoch, false),
    );
  }

  private finish(epoch: number, ok: boolean): void {
    this.active--;
    if (epoch === this.epoch) {
      if (ok) {
        this.failuresInARow = 0;
        this.pauses = 0; // the server coped again: the next trouble starts from the short pause
      } else if (++this.failuresInARow >= this.limits.failuresBeforePause) {
        this.failuresInARow = 0;
        if (++this.pauses >= this.limits.maxPauses) {
          this.gaveUp = true; // repeated refusals: leave the server alone until the next exam
        } else {
          const wait = this.limits.pauseMs * 2 ** (this.pauses - 1);
          this.pausedUntil = this.now() + wait;
          if (this.resumeTimer !== null) clearTimeout(this.resumeTimer);
          this.resumeTimer = setTimeout(() => { this.resumeTimer = null; this.pump(); }, wait);
        }
      }
    }
    this.pump();
  }
}
