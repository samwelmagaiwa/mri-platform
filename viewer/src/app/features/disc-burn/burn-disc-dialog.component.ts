import { Component, DestroyRef, OnInit, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Subscription, catchError, of, switchMap, takeWhile, timer } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { MatFormFieldModule } from '@angular/material/form-field';
import { BurnJob, BurnPlan, BurnStatus, DiscBurnService, DiscMedia, discSize } from './disc-burn.service';

export interface BurnDiscData {
  studyId: string;
  patientLabel?: string;
}

const STAGES: { status: BurnStatus; label: string }[] = [
  { status: 'PREPARING', label: 'Preparing' },
  { status: 'WAITING_FOR_DISC', label: 'Insert disc' },
  { status: 'WRITING', label: 'Writing' },
  { status: 'VERIFYING', label: 'Verifying' },
  { status: 'DONE', label: 'Done' },
];
const POLL_MS = 1000;

/**
 * Burns a study to a patient CD/DVD and follows the job: stage, percentage, the
 * "insert a blank disc" prompt with Retry/Cancel, and the result. Says plainly when no
 * burner is configured or the burn station is offline, and why a burn failed. A simulation
 * (development setting) never looks like a real burn: neutral styling and "no disc was written".
 */
@Component({
    selector: 'app-burn-disc-dialog',
    imports: [FormsModule, MatButtonModule, MatCheckboxModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatProgressBarModule,
        MatProgressSpinnerModule, MatRadioModule, MatSelectModule],
    template: `
    <div class="dlg-header"><mat-icon>album</mat-icon>
      <div><h2 mat-dialog-title>Burn to CD/DVD</h2>
        @if (data.patientLabel) { <span class="sub">{{ data.patientLabel }}</span> }</div>
    </div>

    <mat-dialog-content>
      @if (simulated()) {
        <div class="note sim" role="note"><mat-icon>science</mat-icon>
          <span><strong>Simulation only — no disc will be written.</strong> This is a development setting;
            nothing produced here can be handed to a patient.</span></div>
      }

      @if (job(); as j) {
        <!-- ── Burn in progress / result ─────────────────────────────── -->
        <ol class="stages" aria-label="Burn stages">
          @for (s of stages; track s.status; let i = $index) {
            <li [class.done]="stageState(i) === 'done'" [class.current]="stageState(i) === 'current'"
                [class.failed]="stageState(i) === 'failed'">
              <span class="dot">
                @switch (stageState(i)) {
                  @case ('done') { <mat-icon>check</mat-icon> }
                  @case ('failed') { <mat-icon>close</mat-icon> }
                  @default { {{ i + 1 }} }
                }
              </span>
              <span class="lbl">{{ s.status === 'DONE' && j.simulated ? 'Simulated' : s.label }}</span>
            </li>
          }
        </ol>

        <div class="progress" role="status" aria-live="polite">
          <div class="pct-row">
            <span class="stage">{{ j.stageLabel }}{{ j.active ? '…' : '' }}</span>
            <span class="pct">{{ j.progress }}%</span>
          </div>
          <mat-progress-bar [mode]="j.status === 'QUEUED' ? 'indeterminate' : 'determinate'" [value]="j.progress"
                            [color]="j.status === 'FAILED' || j.status === 'CANCELLED' ? 'warn' : 'primary'"
                            [attr.aria-label]="'Burn progress ' + j.progress + ' percent'"></mat-progress-bar>
          <div class="meta">
            {{ mediaLabel(j.media) }} in {{ j.drive }}
            @if (j.discBytes) { · {{ size(j.discBytes) }}, {{ j.fileCount }} files }
            @if (j.volumeId) { · label {{ j.volumeId }} }
          </div>
          <div class="meta">
            @if (j.reportIncluded) { <mat-icon class="mini ok">description</mat-icon> Signed report included (REPORT.PDF) }
            @else if (j.withoutReportConfirmed) { <mat-icon class="mini warn">warning</mat-icon> Images only: no report on this disc }
            @else { Signed report will be included (REPORT.PDF) }
          </div>
          @if (pollTrouble()) { <div class="meta warn">Lost contact with the server, retrying…</div> }
        </div>

        @switch (j.status) {
          @case ('DONE') {
            @if (j.simulated) {
              <div class="outcome sim" role="status"><mat-icon>science</mat-icon><div>
                <strong>Simulation finished — no disc was written</strong>
                <p>Nothing was burned and there is no disc to hand over. Simulation is a development setting;
                  a real burn needs a burn station or drive (see the runbook).</p>
              </div></div>
            } @else {
              <div class="outcome ok"><mat-icon>verified</mat-icon><div>
                <strong>Disc burned and verified</strong>
                <p>Take the disc from {{ j.drive }}, label it with the patient's name and ID, and hand it over.
                  @if (!j.reportIncluded) { The report is not on this disc; issue it separately once signed. }</p>
              </div></div>
            }
          }
          @case ('FAILED') {
            <div class="outcome bad" role="alert"><mat-icon>error</mat-icon><div>
              <strong>Burn failed</strong><p>{{ j.errorMessage }}</p>
            </div></div>
          }
          @case ('CANCELLED') {
            <div class="outcome warn" role="alert"><mat-icon>cancel</mat-icon><div>
              <strong>Burn cancelled</strong><p>{{ j.errorMessage }}</p>
            </div></div>
          }
          @case ('WAITING_FOR_DISC') {
            <div class="insert" role="alert" aria-live="assertive">
              <mat-icon class="big">album</mat-icon>
              <div>
                <strong>{{ j.prompt || 'Insert a blank ' + mediaLabel(j.media) }}</strong>
                <p>Needed: a blank <b>{{ mediaLabel(j.media) }}</b>
                  @if (j.discBytes) { with room for {{ size(j.discBytes) }} }
                  in {{ j.drive }} (CD holds up to 700 MB, otherwise DVD).
                  Burning starts by itself once the disc is detected; press Retry after inserting it to check at once.</p>
                @if (j.cancelRequested) { <p class="hint">Cancelling…</p> }
              </div>
            </div>
          }
          @default {
            @if (j.cancelRequested) {
              <p class="hint">Cancelling… the burn stops at the next safe point.</p>
            } @else if (j.status === 'WRITING') {
              <p class="hint">Do not open the drive or switch the burner off while writing.</p>
            } @else {
              <p class="hint">You can close this window; the burn continues on the server. Reopen
                “Burn to CD/DVD” on this study to see its progress.</p>
            }
          }
        }
      } @else if (loading()) {
        <div class="loading"><mat-spinner diameter="28"></mat-spinner><span>Checking the burner and study size…</span></div>
      } @else { @if (plan(); as p) {
        <!-- ── Plan: choose disc and drive ──────────────────────────── -->
        <div class="facts">
          <div><span class="k">Images</span><span class="v">{{ p.instanceCount }}</span></div>
          <div><span class="k">Space on disc</span><span class="v">about {{ size(p.estimatedBytes) }}</span></div>
          <div><span class="k">Disc contents</span>
            <span class="v">Images{{ p.report.included ? ' + report PDF' : '' }} + README</span></div>
        </div>

        @if (p.report.included) {
          <div class="note ok"><mat-icon>description</mat-icon>
            <span>The <strong>signed report</strong> is included on the disc as REPORT.PDF.</span></div>
        } @else {
          <div class="note warn" role="alert"><mat-icon>warning</mat-icon>
            <div>
              <strong>{{ p.report.status === 'DRAFT' ? 'The report is still a draft.' : 'This study has no report yet.' }}</strong>
              Only a signed report can go on the disc. Sign it first, or burn the images only and issue the report later.
              <mat-checkbox class="without" [(ngModel)]="withoutReport">Burn the images without the report</mat-checkbox>
            </div>
          </div>
        }

        @if (!p.burner.available) {
          <div class="outcome warn" role="alert"><mat-icon>block</mat-icon><div>
            <strong>No disc burner is configured</strong><p>{{ p.burner.message }}</p>
          </div></div>
        } @else if (!anyDriveReady()) {
          <div class="outcome warn" role="alert"><mat-icon>desktop_access_disabled</mat-icon><div>
            <strong>No burn station is ready</strong><p>{{ p.burner.message }}</p>
          </div></div>
        } @else if (!p.recommendedMedia) {
          <div class="outcome bad" role="alert"><mat-icon>error</mat-icon><div>
            <strong>Too large for a disc</strong><p>{{ reasonFor('DVD') }}</p>
          </div></div>
        } @else {
          <label class="field-label" id="media-label">Disc in the drive</label>
          <mat-radio-group class="media" aria-labelledby="media-label" [(ngModel)]="media">
            @for (m of p.media; track m.media) {
              <mat-radio-button [value]="m.media" [disabled]="!m.fits">
                <strong>{{ m.label }}</strong>
                @if (m.fits) {
                  @if (m.media === p.recommendedMedia) { <span class="tag">recommended</span> }
                } @else { <span class="tag no">too small</span> }
              </mat-radio-button>
            }
          </mat-radio-group>

          @if (p.burner.drives.length > 1) {
            <mat-form-field appearance="outline" subscriptSizing="dynamic" class="drive">
              <mat-label>Drive</mat-label>
              <mat-select [(ngModel)]="drive">
                @for (d of p.burner.drives; track d.id) {
                  <mat-option [value]="d.id" [disabled]="d.busy || !d.ready">
                    {{ d.id }}{{ d.busy ? ' (busy)' : !d.ready ? ' (not ready)' : '' }}</mat-option>
                }
              </mat-select>
            </mat-form-field>
          } @else if (p.burner.drives.length === 1 && p.burner.drives[0].busy) {
            <div class="outcome warn"><mat-icon>hourglass_top</mat-icon><div>
              <strong>Drive {{ p.burner.drives[0].id }} is busy</strong><p>Another disc is being burned. Try again when it finishes.</p>
            </div></div>
          }
          <p class="hint">Have a blank {{ mediaLabel(media) }} ready for <strong>{{ drive }}</strong>{{ driveDetail() }}.
            You will be asked to insert it if the drive is empty; every file is checked after writing.</p>
        }
      } }

      @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      @if (job(); as j) {
        @if (j.active) {
          @if (j.status === 'WAITING_FOR_DISC' && !confirmCancel()) {
            <button mat-stroked-button (click)="confirmCancel.set(true)" [disabled]="j.cancelRequested">Cancel</button>
            <button mat-flat-button color="primary" (click)="recheck()" [disabled]="busy() || j.cancelRequested">
              <mat-icon>refresh</mat-icon> Retry</button>
          } @else if (confirmCancel()) {
            <span class="confirm">{{ j.status === 'WRITING' ? 'The disc will be unusable.' : 'Stop the burn?' }}</span>
            <button mat-stroked-button (click)="confirmCancel.set(false)">Keep burning</button>
            <button mat-flat-button color="warn" (click)="cancel()" [disabled]="busy()">Cancel burn</button>
          } @else {
            <button mat-stroked-button (click)="confirmCancel.set(true)" [disabled]="j.cancelRequested">Cancel burn</button>
            <button mat-flat-button color="primary" mat-dialog-close>Hide</button>
          }
        } @else {
          @if (j.status !== 'DONE') {
            <button mat-stroked-button (click)="reset()">Try again</button>
          }
          <button mat-flat-button color="primary" [mat-dialog-close]="j">Close</button>
        }
      } @else {
        <button mat-stroked-button mat-dialog-close>Close</button>
        @if (canStart()) {
          <button mat-flat-button color="primary" (click)="start()" [disabled]="busy()">
            @if (busy()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>album</mat-icon> }
            Burn {{ mediaLabel(media) }}
          </button>
        }
      }
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header { display: flex; align-items: center; gap: 10px; padding: 20px 24px 0;
      mat-icon { color: #1565c0; font-size: 28px; width: 28px; height: 28px; }
      h2 { margin: 0; font-size: 1.15rem; font-weight: 600; } .sub { color: #78909c; font-size: .8rem; } }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 16px 24px !important; width: min(560px, 100%); }
    .loading { display: flex; align-items: center; gap: 12px; padding: 24px 0; color: #546e7a; }
    .facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 16px;
      div { background: #f5f7fa; border-radius: 6px; padding: 8px 10px; display: flex; flex-direction: column; }
      .k { font-size: .7rem; text-transform: uppercase; letter-spacing: .04em; color: #78909c; }
      .v { font-weight: 600; color: #263238; } }
    .field-label { font-size: .8rem; color: #546e7a; display: block; margin-bottom: 6px; }
    .media { display: flex; flex-direction: column; gap: 4px; margin-bottom: 12px; }
    .tag { margin-left: 8px; font-size: .7rem; padding: 1px 6px; border-radius: 8px; background: #e3f2fd; color: #1565c0;
      &.no { background: #ffebee; color: #c62828; } }
    .drive { width: 100%; margin-bottom: 8px; }
    .hint { color: #546e7a; font-size: .85rem; margin: 8px 0 0; }
    .insert { display: flex; gap: 14px; align-items: flex-start; padding: 16px; border-radius: 8px; margin-top: 4px;
      background: #e3f2fd; color: #0d47a1; border: 2px dashed #64b5f6;
      strong { font-size: 1.05rem; display: block; } p { margin: 6px 0 0; font-size: .85rem; }
      .big { font-size: 40px; width: 40px; height: 40px; flex: none; animation: spin 3s linear infinite; } }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .insert .big { animation: none; } }
    .note { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 6px; margin-bottom: 14px;
      font-size: .85rem; &.sim { background: #ede7f6; color: #4527a0; } &.ok { background: #e8f5e9; color: #1b5e20; }
      &.warn { background: #fff3e0; color: #bf360c; } mat-icon { flex: none; } .without { display: block; margin: 6px 0 0 -8px; } }
    .mini { font-size: 15px; width: 15px; height: 15px; vertical-align: -3px; &.ok { color: #2e7d32; } &.warn { color: #e65100; } }
    .stages { list-style: none; display: flex; padding: 0; margin: 0 0 18px; gap: 4px;
      li { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 4px; color: #90a4ae; font-size: .78rem;
        position: relative; }
      li:not(:last-child)::after { content: ''; position: absolute; top: 13px; left: calc(50% + 16px); right: calc(-50% + 16px);
        height: 2px; background: #cfd8dc; }
      li.done:not(:last-child)::after { background: #43a047; }
      .dot { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; font-weight: 600;
        background: #eceff1; color: #78909c; mat-icon { font-size: 18px; width: 18px; height: 18px; } }
      li.done .dot { background: #43a047; color: #fff; } li.done { color: #2e7d32; }
      li.current .dot { background: #1565c0; color: #fff; box-shadow: 0 0 0 4px #bbdefb; } li.current { color: #1565c0; font-weight: 600; }
      li.failed .dot { background: #c62828; color: #fff; } li.failed { color: #c62828; } }
    .progress { margin-bottom: 14px;
      .pct-row { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 6px; }
      .stage { font-weight: 600; color: #263238; }
      .pct { font-size: 1.6rem; font-weight: 700; color: #1565c0; font-variant-numeric: tabular-nums; }
      mat-progress-bar { height: 10px; border-radius: 5px; }
      .meta { margin-top: 6px; font-size: .78rem; color: #78909c; &.warn { color: #e65100; } } }
    .outcome { display: flex; gap: 12px; padding: 12px 14px; border-radius: 6px; margin-top: 4px;
      p { margin: 4px 0 0; } mat-icon { flex: none; }
      &.ok { background: #e8f5e9; color: #1b5e20; } &.warn { background: #fff3e0; color: #bf360c; }
      &.bad { background: #ffebee; color: #b71c1c; } &.sim { background: #eceff1; color: #37474f; } }
    .err { color: #c62828; background: #ffebee; padding: 8px 10px; border-radius: 4px; margin-top: 12px; }
    .confirm { color: #c62828; font-size: .85rem; margin-right: auto; }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; flex-wrap: wrap; }
    @media (max-width: 600px) { .facts { grid-template-columns: 1fr; } mat-dialog-content { padding: 12px 16px !important; } }
  `]
})
export class BurnDiscDialogComponent implements OnInit {
  private readonly burns = inject(DiscBurnService);
  private readonly destroyRef = inject(DestroyRef);
  readonly ref = inject(MatDialogRef<BurnDiscDialogComponent>);
  readonly data: BurnDiscData = inject(MAT_DIALOG_DATA);

  readonly stages = STAGES;
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly plan = signal<BurnPlan | null>(null);
  readonly job = signal<BurnJob | null>(null);
  readonly confirmCancel = signal(false);
  readonly pollTrouble = signal(false);

  media: DiscMedia = 'CD';
  drive = '';
  /** Operator confirmed an images-only disc (report not signed). Signal: canStart() depends on it. */
  readonly withoutReportConfirmed = signal(false);
  get withoutReport(): boolean { return this.withoutReportConfirmed(); }
  set withoutReport(value: boolean) { this.withoutReportConfirmed.set(value); }
  private poll?: Subscription;

  readonly simulated = computed(() => this.job()?.simulated ?? this.plan()?.burner.simulated ?? false);
  readonly canStart = computed(() => {
    const p = this.plan();
    return !!p && p.burner.available && !!p.recommendedMedia && p.burner.drives.some(d => !d.busy && d.ready)
      && (p.report.included || this.withoutReportConfirmed());
  });

  ngOnInit(): void {
    this.loadPlan();
  }

  loadPlan(): void {
    this.loading.set(true);
    this.error.set(null);
    this.burns.plan(this.data.studyId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => {
        this.plan.set(p);
        this.media = p.recommendedMedia ?? 'CD';
        this.drive = p.burner.drives.find(d => !d.busy && d.ready)?.id ?? p.burner.drives[0]?.id ?? '';
        this.loading.set(false);
        if (p.activeJob) this.follow(p.activeJob);
      },
      error: (e: HttpErrorResponse) => { this.error.set(message(e, 'Could not check the burner')); this.loading.set(false); },
    });
  }

  start(): void {
    this.busy.set(true);
    this.error.set(null);
    this.burns.start(this.data.studyId, this.drive, this.media, this.withoutReport).subscribe({
      next: j => { this.busy.set(false); this.follow(j); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.error.set(message(e, 'Could not start the burn')); },
    });
  }

  cancel(): void {
    const j = this.job();
    if (!j) return;
    this.busy.set(true);
    this.burns.cancel(j.id).subscribe({
      next: updated => { this.busy.set(false); this.confirmCancel.set(false); this.job.set(updated); },
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.confirmCancel.set(false); this.error.set(message(e, 'Could not cancel')); },
    });
  }

  /** Operator inserted the disc: ask the drive to look now (it also re-checks every few seconds). */
  recheck(): void {
    const j = this.job();
    if (!j) return;
    this.busy.set(true);
    this.burns.recheck(j.id).subscribe({
      next: () => this.busy.set(false),
      error: (e: HttpErrorResponse) => { this.busy.set(false); this.error.set(message(e, 'Could not check the drive')); },
    });
  }

  anyDriveReady(): boolean {
    return this.plan()?.burner.drives.some(d => d.ready) ?? false;
  }

  /** " (HL-DT-ST DVDRAM GP65)" for the chosen drive, when known. */
  driveDetail(): string {
    const d = this.plan()?.burner.drives.find(x => x.id === this.drive);
    return d?.ready && d.detail ? ` (${d.detail})` : '';
  }

  /** Back to the plan after a failed or cancelled burn. */
  reset(): void {
    this.poll?.unsubscribe();
    this.job.set(null);
    this.ref.disableClose = false;
    this.loadPlan();
  }

  stageState(index: number): 'done' | 'current' | 'failed' | 'todo' {
    const j = this.job();
    if (!j) return 'todo';
    if (j.status === 'DONE') return 'done';
    const reached = this.lastStageIndex(j);
    if (index < reached) return 'done';
    if (index > reached) return 'todo';
    return j.status === 'FAILED' || j.status === 'CANCELLED' ? 'failed' : 'current';
  }

  mediaLabel(m: DiscMedia | null | undefined): string {
    return m === 'DVD' ? 'DVD' : 'CD';
  }

  reasonFor(m: DiscMedia): string {
    return this.plan()?.media.find(o => o.media === m)?.reason ?? '';
  }

  size(bytes: number | null): string {
    return discSize(bytes);
  }

  /** Stage the job reached: for FAILED/CANCELLED, inferred from where the progress stopped. */
  private lastStageIndex(j: BurnJob): number {
    switch (j.status) {
      case 'QUEUED': case 'PREPARING': return 0;
      case 'WAITING_FOR_DISC': return 1;
      case 'WRITING': return 2;
      case 'VERIFYING': return 3;
      case 'DONE': return 4;
      default: return j.progress >= 75 ? 3 : j.progress > 25 ? 2 : j.progress === 25 ? 1 : 0;
    }
  }

  private follow(initial: BurnJob): void {
    this.job.set(initial);
    this.poll?.unsubscribe();
    if (!initial.active) return;
    this.ref.disableClose = true;   // closing only through Hide, so the operator knows it keeps running
    this.poll = timer(POLL_MS, POLL_MS).pipe(
      switchMap(() => this.burns.job(initial.id).pipe(
        catchError(() => { this.pollTrouble.set(true); return of(null); }))),
      takeWhile(j => j === null || j.active, true),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(j => {
      if (!j) return;
      this.pollTrouble.set(false);
      this.job.set(j);
      if (!j.active) this.ref.disableClose = false;
    });
  }
}

function message(e: HttpErrorResponse, fallback: string): string {
  const body = e.error;
  if (body?.fields) return Object.entries(body.fields).map(([f, m]) => `${f}: ${m}`).join('; ');
  return body?.error || fallback;
}
