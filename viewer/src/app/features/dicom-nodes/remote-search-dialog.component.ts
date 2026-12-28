import { Component, OnDestroy, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription, interval, switchMap, takeWhile } from 'rxjs';
import { DicomNode } from './dicom-nodes.component';

interface RemoteStudy {
  studyInstanceUid: string;
  patientId: string | null;
  patientName: string | null;
  studyDate: string | null;
  studyDescription: string | null;
  accessionNumber: string | null;
  modalitiesInStudy: string | null;
  alreadyInPacs: boolean;
}

interface RetrieveJob { jobId: string; state: string | null; progress: number; error: string | null; }

/** Search a remote PACS (C-FIND) and pull studies into ours (C-MOVE). */
@Component({
    selector: 'app-remote-search-dialog',
    imports: [ReactiveFormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule,
        MatInputModule, MatProgressBarModule, MatProgressSpinnerModule, MatTooltipModule],
    template: `
    <div class="dlg-header">
      <mat-icon>travel_explore</mat-icon>
      <div>
        <h2 mat-dialog-title>Search {{ node.name }}</h2>
        <span class="sub">{{ node.aet }} · {{ node.host }}:{{ node.port }}</span>
      </div>
    </div>
    <mat-dialog-content>
      <form [formGroup]="form" (ngSubmit)="search()" class="criteria">
        <mat-form-field appearance="outline"><mat-label>Patient ID</mat-label>
          <input matInput formControlName="patientId" autocomplete="off"></mat-form-field>
        <mat-form-field subscriptSizing="dynamic" appearance="outline"><mat-label>Patient name</mat-label>
          <input matInput formControlName="patientName" placeholder="JUMA*" autocomplete="off">
          <mat-hint>* = any characters</mat-hint></mat-form-field>
        <mat-form-field appearance="outline"><mat-label>Accession</mat-label>
          <input matInput formControlName="accessionNumber" autocomplete="off"></mat-form-field>
        <mat-form-field appearance="outline"><mat-label>From</mat-label>
          <input matInput type="date" formControlName="from"></mat-form-field>
        <mat-form-field appearance="outline"><mat-label>To</mat-label>
          <input matInput type="date" formControlName="to"></mat-form-field>
        <mat-form-field appearance="outline" class="narrow"><mat-label>Modality</mat-label>
          <input matInput formControlName="modality" placeholder="MR" autocomplete="off"></mat-form-field>
        <button mat-flat-button color="primary" type="submit" [disabled]="searching()">
          @if (searching()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>search</mat-icon> }
          Search
        </button>
      </form>
      @if (searching()) { <mat-progress-bar mode="indeterminate"></mat-progress-bar> }
      @if (error()) { <div class="error" role="alert"><mat-icon>error_outline</mat-icon> {{ error() }}</div> }

      @if (results(); as rows) {
        <div class="results-head">{{ rows.length }} {{ rows.length === 1 ? 'study' : 'studies' }}
          @if (rows.length >= 200) { (first 200 — narrow the search) }</div>
        <div class="table-wrap">
          <table class="results">
            <thead><tr><th>Patient</th><th>Date</th><th>Description</th><th>Mod.</th><th>Accession</th><th></th></tr></thead>
            <tbody>
              @for (r of rows; track r.studyInstanceUid) {
                <tr>
                  <td data-label="Patient"><strong>{{ r.patientName || '—' }}</strong><div class="muted">{{ r.patientId }}</div></td>
                  <td data-label="Date">{{ formatDate(r.studyDate) }}</td>
                  <td data-label="Description">{{ r.studyDescription || '—' }}</td>
                  <td data-label="Modality">{{ r.modalitiesInStudy || '—' }}</td>
                  <td data-label="Accession" class="mono">{{ r.accessionNumber || '—' }}</td>
                  <td class="act">
                    @if (r.alreadyInPacs) {
                      <span class="have" matTooltip="We already hold this study"><mat-icon>check_circle</mat-icon> In PACS</span>
                    } @else if (jobs()[r.studyInstanceUid]) {
                      @let job = jobs()[r.studyInstanceUid];
                      <span class="job" [class.fail]="job.state === 'Failure'">
                        @if (job.state === 'Success') { <mat-icon>check_circle</mat-icon> Retrieved }
                        @else if (job.state === 'Failure') { <mat-icon>error</mat-icon> {{ job.error || 'Failed' }} }
                        @else { <mat-spinner diameter="14"></mat-spinner> {{ job.progress }}% }
                      </span>
                    } @else {
                      <button mat-stroked-button color="primary" (click)="retrieve(r)">
                        <mat-icon>download</mat-icon> Retrieve
                      </button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="6" class="empty">No studies match.</td></tr>
              }
            </tbody>
          </table>
        </div>
        <p class="note">Retrieved studies arrive through normal intake and appear on the worklist about a minute after they finish.</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end"><button mat-stroked-button mat-dialog-close>Close</button></mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header { display: flex; align-items: center; gap: 10px; padding: 20px 24px 0;
      mat-icon { color: #327ebd; font-size: 28px; width: 28px; height: 28px; }
      h2 { margin: 0; font-size: 1.15rem; font-weight: 600; color: #263238; }
      .sub { color: #78909c; font-size: .8rem; } }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 12px 24px !important; }
    .criteria { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: flex-start;
      mat-form-field { flex: 1 1 150px; min-width: 0; } .narrow { flex: 0 1 100px; }
      button { margin-top: 8px; } }
    .error { display: flex; gap: 6px; align-items: center; color: #c62828; background: #ffebee; padding: 10px 12px; border-radius: 4px; margin: 8px 0; }
    .results-head { margin: 12px 0 6px; color: #546e7a; font-size: .85rem; }
    .table-wrap { overflow-x: auto; }
    .results { width: 100%; border-collapse: collapse; font-size: .85rem;
      th { text-align: left; background: #eef1f6; padding: 8px; color: #455a64; font-weight: 600; }
      td { padding: 8px; border-top: 1px solid #eceff1; vertical-align: top; } }
    .muted { color: #90a4ae; font-size: .75rem; }
    .mono { font-family: 'Cascadia Mono', Consolas, monospace; }
    .act { text-align: right; white-space: nowrap; }
    .have, .job { display: inline-flex; align-items: center; gap: 4px; color: #2e7d32; font-size: .8rem;
      mat-icon { font-size: 18px; width: 18px; height: 18px; } }
    .job.fail { color: #c62828; white-space: normal; }
    .empty { text-align: center; color: #90a4ae; padding: 20px; }
    .note { color: #78909c; font-size: .78rem; margin: 10px 0 0; }
    @media (max-width: 700px) {
      .results thead { display: none; }
      .results tr { display: block; border-top: 1px solid #e0e6ef; padding: 6px 0; }
      .results td { display: flex; justify-content: space-between; gap: 12px; border: 0; padding: 4px 0; }
      .results td[data-label]::before { content: attr(data-label); color: #90a4ae; font-size: .75rem; }
      .act { justify-content: flex-end; }
    }
  `]
})
export class RemoteSearchDialogComponent implements OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly snackBar = inject(MatSnackBar);
  readonly node: DicomNode = inject(MAT_DIALOG_DATA).node;

  readonly searching = signal(false);
  readonly error = signal<string | null>(null);
  readonly results = signal<RemoteStudy[] | null>(null);
  readonly jobs = signal<Record<string, RetrieveJob>>({});
  private readonly polls: Subscription[] = [];

  readonly form = this.fb.nonNullable.group({
    patientId: '', patientName: '', accessionNumber: '', from: '', to: '', modality: '',
  });

  search(): void {
    const v = this.form.getRawValue();
    const date = (s: string) => s.replace(/-/g, '');
    const studyDate = v.from || v.to ? `${date(v.from)}-${date(v.to)}`.replace(/^-$/, '') : '';
    const body = {
      patientId: v.patientId.trim(), patientName: v.patientName.trim(),
      accessionNumber: v.accessionNumber.trim(), studyDate, modality: v.modality.trim().toUpperCase(),
    };
    if (!body.patientId && !body.patientName.replace(/\*/g, '') && !body.accessionNumber && !studyDate && !body.modality) {
      this.error.set('Give at least one search criterion.');
      return;
    }
    this.error.set(null);
    this.searching.set(true);
    this.http.post<RemoteStudy[]>(`/api/v1/dicom-nodes/${encodeURIComponent(this.node.name)}/query`, body)
      .subscribe({
        next: rows => { this.results.set(rows); this.searching.set(false); },
        error: err => {
          const fields = err.error?.fields ? Object.values(err.error.fields).join('; ') : '';
          this.error.set(fields || err.error?.error || 'The remote PACS did not answer');
          this.searching.set(false);
        },
      });
  }

  retrieve(r: RemoteStudy): void {
    this.http.post<RetrieveJob>(`/api/v1/dicom-nodes/${encodeURIComponent(this.node.name)}/retrieve`,
      { studyInstanceUid: r.studyInstanceUid }).subscribe({
      next: job => {
        this.setJob(r.studyInstanceUid, job);
        this.polls.push(interval(2000).pipe(
          switchMap(() => this.http.get<RetrieveJob>(`/api/v1/dicom-nodes/jobs/${job.jobId}`)),
          takeWhile(j => j.state !== 'Success' && j.state !== 'Failure', true),
        ).subscribe({
          next: j => {
            this.setJob(r.studyInstanceUid, j);
            if (j.state === 'Success') {
              this.snackBar.open(`Retrieved ${r.patientName ?? 'study'} — it will appear on the worklist shortly`, 'OK',
                { duration: 5000 });
            }
          },
          error: () => this.setJob(r.studyInstanceUid, { ...job, state: 'Failure', error: 'Lost track of the job' }),
        }));
      },
      error: err => this.snackBar.open(err.error?.error ?? 'Retrieve could not start', 'Dismiss', { panelClass: 'snack-error' }),
    });
  }

  formatDate(d: string | null): string {
    return d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : (d || '—');
  }

  private setJob(uid: string, job: RetrieveJob): void {
    this.jobs.update(m => ({ ...m, [uid]: job }));
  }

  ngOnDestroy(): void {
    this.polls.forEach(p => p.unsubscribe());
  }
}
