import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { apiError } from '../core/api-error';
import { formatPersonName } from '../core/dicom-json';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import { DicomServersApi, RemoteStudy, RetrieveJob, RetrieveSource } from './dicom-servers.api';
import { DicomServersDialogComponent } from './dicom-servers-dialog.component';
import { SearchForm, toQuery } from './server-form';

interface Found { server: string; study: RemoteStudy; job: RetrieveJob | null; error: string }

const POLL_MS = 2000;

/** Searches other DICOM servers and asks the PACS to fetch a study from one. Closes with true when something arrived. */
@Component({
  selector: 'pp-retrieve-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'ret.title' | t" (closed)="close()">
      @if (!loading() && !sources().length) { <div class="warn">{{ 'ret.noServers' | t }}</div> }
      <div class="servers" role="group" [attr.aria-label]="'ret.servers' | t">
        @for (s of sources(); track s.name) {
          <label><input type="checkbox" [checked]="picked.has(s.name)" (change)="toggle(s.name)" /> {{ s.name }}@if (s.location) { <span class="dim loc">({{ s.location }})</span> }</label>
        }
      </div>
      <form class="criteria" (ngSubmit)="search()" autocomplete="off">
        <label>{{ 'wl.colPatientId' | t }}<input class="pp-input" name="pid" [(ngModel)]="f.patientId" maxlength="64" /></label>
        <label>{{ 'wl.colPatientName' | t }}<input class="pp-input" name="pname" [(ngModel)]="f.patientName" maxlength="64" placeholder="JUMA*" /></label>
        <label>{{ 'wl.colAccession' | t }}<input class="pp-input" name="acc" [(ngModel)]="f.accession" maxlength="16" /></label>
        <label>{{ 'wl.colModality' | t }}<input class="pp-input short" name="mod" [(ngModel)]="f.modality" maxlength="16" placeholder="MR" /></label>
        <label>{{ 'wl.fromDate' | t }}<input class="pp-input" type="date" name="from" [(ngModel)]="f.from" /></label>
        <label>{{ 'wl.toDate' | t }}<input class="pp-input" type="date" name="to" [(ngModel)]="f.to" /></label>
        <button type="submit" class="pp-btn primary" [disabled]="searching() || !picked.size">{{ 'common.search' | t }}</button>
      </form>
      @for (p of problems(); track p) { <div class="err" role="alert">{{ p }}</div> }
      @if (searching()) { <div role="status">{{ 'ret.searching' | t }}</div> }
      @else if (searched() && !found().length && !problems().length) { <div class="dim">{{ 'ret.nothing' | t }}</div> }
      @if (found().length) {
        <div class="results">
          <table>
            <thead><tr>
              <th>{{ 'ret.server' | t }}</th><th>{{ 'wl.colPatientName' | t }}</th><th>{{ 'wl.colPatientId' | t }}</th><th>{{ 'wl.colStudyDate' | t }}</th>
              <th>{{ 'wl.colModality' | t }}</th><th>{{ 'wl.colStudyDesc' | t }}</th><th></th>
            </tr></thead>
            <tbody>
              @for (r of found(); track $index) {
                <tr>
                  <td>{{ r.server }}</td><td>{{ name(r.study.patientName) }}</td><td>{{ r.study.patientId }}</td><td>{{ r.study.studyDate }}</td>
                  <td>{{ r.study.modalitiesInStudy }}</td><td>{{ r.study.studyDescription }}</td>
                  <td>
                    @if (r.error) { <span class="err">{{ r.error }}</span> }
                    @else if (r.job?.state === 'Success') { <span class="ok">{{ 'ret.done' | t }}</span> }
                    @else if (r.job) { <span>{{ 'ret.running' | t: { pct: r.job.progress } }}</span> }
                    @else {
                      @if (r.study.alreadyInPacs) { <span class="dim">{{ 'ret.inPacs' | t }}</span> }
                      <button type="button" class="pp-btn" [disabled]="!r.study.studyInstanceUid" (click)="retrieve(r)">{{ 'ret.get' | t }}</button>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      @if (retrieved()) { <div class="ok">{{ 'ret.doneHint' | t }}</div> }
      <ng-container footer>
        @if (isAdmin) { <button type="button" class="pp-btn" (click)="manage()">{{ 'ds.open' | t }}</button> }
        <button type="button" class="pp-btn" (click)="close()">{{ 'common.close' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`
    .servers { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-bottom: 8px; }
    .criteria { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; max-width: 760px; margin-bottom: 8px; }
    .criteria label { display: flex; flex-direction: column; gap: 3px; } .short { width: 70px; }
    .results { max-height: 320px; overflow: auto; min-width: 760px; }
    table { width: 100%; border-collapse: collapse; } th, td { text-align: left; padding: 3px 8px; border-bottom: 1px solid #2b2b2d; white-space: nowrap; }
    th { position: sticky; top: 0; background: #2f3033; } td .pp-btn { margin-left: 6px; }
    .loc { margin-left: 4px; }
    .dim { color: var(--pp-text-dim); } .err { color: #ff8e8a; } .ok { color: var(--pp-ok); } .warn { color: var(--pp-warn); }`],
})
export class RetrieveDialogComponent implements OnInit {
  private readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly dialog = inject(Dialog);
  private readonly api = inject(DicomServersApi);
  private readonly i18n = inject(I18nService);
  readonly isAdmin = inject(PpAuthService).hasRole('ADMIN');

  readonly sources = signal<RetrieveSource[]>([]);
  readonly found = signal<Found[]>([]);
  readonly problems = signal<string[]>([]);
  readonly loading = signal(true);
  readonly searching = signal(false);
  readonly searched = signal(false);
  readonly retrieved = signal(false);
  readonly picked = new Set<string>();
  f: SearchForm = { patientId: '', patientName: '', accession: '', modality: '', from: '', to: '' };
  readonly name = (n: string | null) => formatPersonName(n ?? '');

  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.timers.forEach(clearTimeout);
    });
  }

  ngOnInit(): void {
    void this.loadSources();
  }

  toggle(name: string): void {
    if (!this.picked.delete(name)) this.picked.add(name);
  }

  manage(): void {
    const ref = this.dialog.open(DicomServersDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' });
    ref.closed.subscribe(() => void this.loadSources());
  }

  async search(): Promise<void> {
    const query = toQuery(this.f);
    if (!query) { this.problems.set([this.i18n.t('ret.needOne')]); return; }
    this.searching.set(true);
    this.problems.set([]);
    this.found.set([]);
    const servers = this.sources().filter((s) => this.picked.has(s.name)).map((s) => s.name);
    const answers = await Promise.allSettled(servers.map((s) => firstValueFrom(this.api.query(s, query))));
    answers.forEach((a, i) => {
      if (a.status === 'fulfilled') {
        this.found.update((all) => [...all, ...a.value.map((study) => ({ server: servers[i], study, job: null, error: '' }))]);
      } else {
        const error = apiError(a.reason, this.i18n, 'ret.searchFail');
        this.problems.update((p) => [...p, this.i18n.t('ret.serverFail', { name: servers[i], error })]);
      }
    });
    this.searching.set(false);
    this.searched.set(true);
  }

  async retrieve(r: Found): Promise<void> {
    const uid = r.study.studyInstanceUid;
    if (!uid || r.job) return;
    r.job = { jobId: '', state: 'Pending', progress: 0, error: null };
    try {
      this.follow(r, await firstValueFrom(this.api.retrieve(r.server, uid)));
    } catch (e) {
      this.failed(r, apiError(e, this.i18n, 'ret.retrieveFail'));
    }
  }

  close(): void {
    this.ref.close(this.retrieved());
  }

  private follow(r: Found, job: RetrieveJob): void {
    if (this.destroyed) return;
    r.job = job;
    if (job.state === 'Success') { this.retrieved.set(true); return; }
    if (job.state === 'Failure') { this.failed(r, this.i18n.t('ret.failed', { error: job.error ?? '' })); return; }
    const timer = setTimeout(async () => {
      this.timers.delete(timer);
      try {
        this.follow(r, await firstValueFrom(this.api.job(job.jobId)));
      } catch (e) {
        this.failed(r, apiError(e, this.i18n, 'ret.retrieveFail'));
      }
    }, POLL_MS);
    this.timers.add(timer);
  }

  /** Clears the job so the study can be asked for again after the message is read. */
  private failed(r: Found, message: string): void {
    r.job = null;
    r.error = message;
  }

  private async loadSources(): Promise<void> {
    try {
      const list = await firstValueFrom(this.api.sources(this.isAdmin));
      this.sources.set(list);
      this.picked.clear();
      list.filter((s) => s.autoSearch).forEach((s) => this.picked.add(s.name));
      if (!this.picked.size && list.length === 1) this.picked.add(list[0].name);
    } catch (e) {
      this.problems.set([apiError(e, this.i18n, 'ds.loadFail')]);
    } finally {
      this.loading.set(false);
    }
  }
}
