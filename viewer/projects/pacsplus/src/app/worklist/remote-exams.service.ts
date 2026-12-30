import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { apiError } from '../core/api-error';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { I18nService } from '../core/i18n/i18n.service';
import { DicomServersApi, RetrieveSource } from '../dicom-servers/dicom-servers.api';
import type { ExamRow } from './exam.model';
import { RemotePlan, toRemoteRow } from './remote-exams';

export const RETRIEVE_POLL_MS = 1500;
/** A long date range is many searches. Past this many, they are spaced out so that the platform's per-user request
 *  limit is never used up and the rest of the app keeps working while the list fills. */
const BURST = 12;
export const SPACING_MS = 400;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The other server ran the retrieval and reported that it failed. */
export class RetrieveFailed extends Error {
  /** {@code streamed}: the platform read the images from the server, which then needs no record of the platform. */
  constructor(message: string, readonly streamed = false) {
    super(message);
  }
}

/**
 * The studies the automatically searched DICOM servers hold, for the IMAGES tab, and fetching one of them. The
 * platform does the DICOM work and audits it; this only asks. One per worklist.
 */
@Injectable()
export class RemoteExams {
  private readonly api = inject(DicomServersApi);
  private readonly auth = inject(PpAuthService);
  private readonly i18n = inject(I18nService);

  /** Everything the last search returned, before the filters that are applied on this computer. */
  readonly rows = signal<ExamRow[]>([]);
  /** How far a running search has got; null when none is running. */
  readonly searching = signal<{ done: number; total: number } | null>(null);
  readonly problems = signal<string[]>([]);
  /** The servers searched automatically; null until they have been read. */
  readonly servers = signal<RetrieveSource[] | null>(null);
  /** Percent done of each retrieval in progress, by StudyInstanceUID. */
  readonly retrieving = signal<ReadonlyMap<string, number>>(new Map());

  private generation = 0;
  private asked = '';
  private wanted: RemotePlan = { queries: [], reason: '' };
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.generation++;
    });
  }

  /**
   * Runs the plan on every automatically searched server. The same question is not asked twice unless `force` is set
   * (the user pressed Search or Refresh), which also re-reads the list of servers.
   */
  async search(requested: RemotePlan, force: boolean): Promise<void> {
    this.wanted = requested;
    let servers = this.servers();
    if (force || servers === null) {
      try {
        servers = (await firstValueFrom(this.api.sources(this.auth.hasRole('ADMIN')))).filter((s) => s.autoSearch);
      } catch (e) {
        this.problems.set([apiError(e, this.i18n, 'ds.loadFail')]);
        return;
      }
      if (this.destroyed) return;
      this.servers.set(servers);
    }
    // The newest question, in case another was put while the servers were being read.
    const plan = this.wanted;
    const question = JSON.stringify([servers.map((s) => s.name), plan.queries]);
    if (!force && question === this.asked) return;
    this.asked = question;
    const generation = ++this.generation;
    const total = servers.length * plan.queries.length;
    this.rows.set([]);
    this.problems.set([]);
    this.searching.set(total ? { done: 0, total } : null);
    if (!total) return;

    const found = new Map<string, ExamRow>();
    let done = 0;
    await Promise.all(servers.map(async ({ name }) => {
      for (const query of plan.queries) {
        if (generation !== this.generation) return;
        try {
          const studies = await firstValueFrom(this.api.query(name, query));
          if (generation !== this.generation) return;
          for (const study of studies) {
            const row = toRemoteRow(name, study);
            if (row && !found.has(row.studyInstanceUid!)) found.set(row.studyInstanceUid!, row);
          }
          this.rows.set([...found.values()]);
          this.searching.set({ done: ++done, total });
          if (plan.queries.length > BURST && done < total) await pause(SPACING_MS * servers.length);
        } catch (e) {
          if (generation !== this.generation) return;
          this.asked = ''; // the same question may be asked again once the server answers
          const error = apiError(e, this.i18n, 'ret.searchFail');
          this.problems.update((all) => [...all, this.i18n.t('ret.serverFail', { name, error })]);
          return; // a server that does not answer would fail for every other stretch of days too
        }
      }
    }));
    if (generation === this.generation) this.searching.set(null);
  }

  /**
   * Brings a study here and returns the platform's identifier for it. Returns null when it is already being brought,
   * or the worklist has gone.
   */
  async retrieve(row: ExamRow): Promise<string | null> {
    const remote = row.remote!;
    if (remote.studyId) return remote.studyId;
    if (this.retrieving().has(remote.uid)) return null;
    this.track(remote.uid, 0);
    try {
      let job = await firstValueFrom(this.api.retrieve(remote.server, remote.uid));
      while (job.state !== 'Success' && job.state !== 'Failure') {
        this.track(remote.uid, job.progress);
        await pause(RETRIEVE_POLL_MS);
        if (this.destroyed) return null;
        job = await firstValueFrom(this.api.job(job.jobId));
      }
      if (job.state === 'Failure') throw new RetrieveFailed(job.error ?? '', job.streamed);
      const { studyId } = await firstValueFrom(this.api.register(remote.uid));
      this.rows.update((rows) => rows.map((r) => (r.studyInstanceUid === remote.uid ? { ...r, id: studyId, remote: { ...r.remote!, studyId } } : r)));
      return studyId;
    } finally {
      this.track(remote.uid, null);
    }
  }

  /** Takes over what has changed on the platform for a study it holds (the report was signed, say). */
  patch(studyId: string, changes: Pick<ExamRow, 'status' | 'priority'>): void {
    this.rows.update((rows) => rows.map((r) => (r.id === studyId ? { ...r, ...changes } : r)));
  }

  private track(uid: string, percent: number | null): void {
    this.retrieving.update((all) => {
      const next = new Map(all);
      if (percent === null) next.delete(uid);
      else next.set(uid, percent);
      return next;
    });
  }
}
