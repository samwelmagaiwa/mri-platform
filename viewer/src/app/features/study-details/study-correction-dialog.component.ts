import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { SeriesInfo, StudyDetail } from '../../core/models/study.model';

export type CorrectionMode = 'patient' | 'merge' | 'split';

export interface CorrectionDialogData {
  mode: CorrectionMode;
  study: StudyDetail;
}

interface Candidate { id: string; patientName: string | null; patientId: string | null; accessionNumber: string | null;
  studyDate: string | null; description: string | null; modality: string | null; }

/**
 * Change the identity of stored images: correct the patient, merge another study into this
 * one, or split series into a new study. A reason is always required; the server records
 * the values before and after.
 */
@Component({
    selector: 'app-study-correction-dialog',
    imports: [ReactiveFormsModule, MatButtonModule, MatButtonToggleModule, MatCheckboxModule, MatDialogModule,
        MatFormFieldModule, MatIconModule, MatInputModule, MatProgressSpinnerModule, MatRadioModule],
    template: `
    <div class="dlg-header"><mat-icon>{{ icon }}</mat-icon><h2 mat-dialog-title>{{ title }}</h2></div>
    <mat-dialog-content>
      <div class="warn"><mat-icon>warning_amber</mat-icon>
        <span>This rewrites the stored images. It is refused if the report is signed or AI is running.
          Everything is recorded with the values before and after.</span></div>

      <div class="current">
        <strong>This study:</strong> {{ s.patientName || '—' }} · {{ s.patientId || '—' }} ·
        {{ s.accessionNumber || '—' }} · {{ s.studyDate || '—' }}
      </div>

      <form [formGroup]="form" id="corrForm" (ngSubmit)="submit()" class="form">
        @if (data.mode === 'patient') {
          <mat-form-field appearance="outline">
            <mat-label>Correct patient ID (MRN)</mat-label><input matInput formControlName="patientId" required>
          </mat-form-field>
          <div class="row">
            <mat-form-field appearance="outline"><mat-label>Family name</mat-label>
              <input matInput formControlName="familyName" required></mat-form-field>
            <mat-form-field appearance="outline"><mat-label>Given name(s)</mat-label>
              <input matInput formControlName="givenName"></mat-form-field>
          </div>
          <div class="row">
            <mat-form-field appearance="outline"><mat-label>Date of birth</mat-label>
              <input matInput type="date" formControlName="birthDate"></mat-form-field>
            <div class="sex">
              <mat-button-toggle-group formControlName="sex" aria-label="Sex">
                <mat-button-toggle value="F">F</mat-button-toggle><mat-button-toggle value="M">M</mat-button-toggle>
                <mat-button-toggle value="O">Other</mat-button-toggle>
              </mat-button-toggle-group>
            </div>
          </div>
        }

        @if (data.mode === 'merge') {
          <p class="lead">Choose the study whose series should move into this one. That study's record is then retired.</p>
          <div class="row">
            <mat-form-field appearance="outline" class="grow"><mat-label>Search</mat-label>
              <input matInput #q [value]="s.patientId || ''" (keydown.enter)="$event.preventDefault(); search(q.value)"
                     placeholder="Patient ID, name or accession"></mat-form-field>
            <button mat-stroked-button type="button" (click)="search(q.value)"><mat-icon>search</mat-icon> Find</button>
          </div>
          <mat-radio-group formControlName="sourceStudyId" class="cands" aria-label="Study to merge">
            @for (c of candidates(); track c.id) {
              <mat-radio-button [value]="c.id">
                {{ c.patientName || '—' }} · {{ c.patientId || '—' }} · {{ c.accessionNumber || '—' }} · {{ c.studyDate || '—' }}
                · {{ c.modality || '' }} {{ c.description || '' }}
              </mat-radio-button>
            } @empty {
              <p class="muted">{{ searched() ? 'No other study found.' : 'Search to list candidate studies.' }}</p>
            }
          </mat-radio-group>
        }

        @if (data.mode === 'split') {
          <p class="lead">Tick the series to move into a new study (not all of them).</p>
          <div class="cands">
            @for (ser of series; track ser.id) {
              <mat-checkbox [checked]="chosen().has(ser.id)" (change)="toggleSeries(ser.id)">
                #{{ ser.seriesNumber ?? '—' }} {{ ser.description || 'Unnamed series' }} · {{ ser.modality }} · {{ ser.imageCount }} images
              </mat-checkbox>
            }
          </div>
        }

        <mat-form-field subscriptSizing="dynamic" appearance="outline">
          <mat-label>Reason (kept in the record)</mat-label>
          <textarea matInput formControlName="reason" rows="2" required
                    placeholder="e.g. Wrong patient selected on the scanner worklist"></textarea>
          <mat-hint>At least 10 characters</mat-hint>
        </mat-form-field>
        @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close [disabled]="saving()">Cancel</button>
      <button mat-flat-button color="warn" type="submit" form="corrForm" [disabled]="!canSubmit() || saving()">
        @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>{{ icon }}</mat-icon> } {{ actionLabel }}
      </button>
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header { display: flex; align-items: center; gap: 10px; padding: 20px 24px 0;
      mat-icon { color: #e65100; } h2 { margin: 0; font-size: 1.15rem; font-weight: 600; } }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 16px 24px !important; width: min(640px, 100%); }
    .warn { display: flex; gap: 8px; background: #fff3e0; color: #bf360c; padding: 10px 12px; border-radius: 4px; font-size: .85rem;
      mat-icon { flex-shrink: 0; } }
    .current { margin: 12px 0; padding: 8px 12px; background: #f5f7fb; border-radius: 4px; font-size: .85rem; }
    .form { display: flex; flex-direction: column; gap: 4px; }
    .row { display: flex; gap: 12px; align-items: flex-start; mat-form-field { flex: 1; min-width: 0; } .grow { flex: 1; } button { margin-top: 8px; } }
    .sex { padding-top: 8px; }
    .lead { margin: 0 0 8px; color: #455a64; }
    .cands { display: flex; flex-direction: column; gap: 6px; max-height: 240px; overflow: auto; margin-bottom: 12px; }
    .muted { color: #90a4ae; }
    .err { color: #c62828; background: #ffebee; padding: 8px 10px; border-radius: 4px; }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
    @media (max-width: 600px) { .row { flex-direction: column; gap: 0; } mat-dialog-content { padding: 12px 16px !important; } }
  `]
})
export class StudyCorrectionDialogComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly ref = inject(MatDialogRef<StudyCorrectionDialogComponent>);
  readonly data: CorrectionDialogData = inject(MAT_DIALOG_DATA);
  readonly s = this.data.study;
  readonly series: SeriesInfo[] = [...(this.data.study.series ?? [])]
    .sort((a, b) => (a.seriesNumber ?? 0) - (b.seriesNumber ?? 0));

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly candidates = signal<Candidate[]>([]);
  readonly searched = signal(false);
  readonly chosen = signal<Set<string>>(new Set());

  readonly title = { patient: 'Correct patient', merge: 'Merge another study into this one', split: 'Split series into a new study' }[this.data.mode];
  readonly icon = { patient: 'person_search', merge: 'call_merge', split: 'call_split' }[this.data.mode];
  readonly actionLabel = { patient: 'Correct patient', merge: 'Merge', split: 'Split' }[this.data.mode];

  private readonly names = (this.s.patientName ?? '').split('^');
  readonly form = this.fb.nonNullable.group({
    patientId: [this.s.patientId ?? '', [Validators.maxLength(64)]],
    familyName: [this.names[0] ?? '', [Validators.maxLength(100)]],
    givenName: [this.names[1] ?? '', [Validators.maxLength(100)]],
    birthDate: [''],
    sex: [''],
    sourceStudyId: [''],
    reason: ['', [Validators.required, Validators.minLength(10), Validators.maxLength(500)]],
  });

  ngOnInit(): void {
    if (this.data.mode === 'merge' && this.s.patientId) this.search(this.s.patientId);
  }

  canSubmit(): boolean {
    const v = this.form.getRawValue();
    if (this.form.controls.reason.invalid) return false;
    switch (this.data.mode) {
      case 'patient': return !!v.patientId.trim() && !!v.familyName.trim();
      case 'merge': return !!v.sourceStudyId;
      case 'split': return this.chosen().size > 0 && this.chosen().size < this.series.length;
    }
  }

  search(q: string): void {
    if (!q.trim()) return;
    this.http.get<{ content: Candidate[] }>('/api/v1/studies', { params: { q: q.trim(), page: 0, size: 20 } })
      .subscribe({
        next: page => {
          this.candidates.set((page.content ?? []).filter(c => c.id !== this.s.id));
          this.searched.set(true);
        },
        error: () => this.error.set('Search failed'),
      });
  }

  toggleSeries(id: string): void {
    this.chosen.update(set => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  submit(): void {
    if (!this.canSubmit()) return;
    const v = this.form.getRawValue();
    const base = `/api/v1/studies/${this.s.id}/corrections`;
    const req$ = this.data.mode === 'patient'
      ? this.http.post(`${base}/patient`, { patientId: v.patientId.trim(), familyName: v.familyName.trim(),
          givenName: v.givenName.trim() || null, birthDate: v.birthDate || null, sex: v.sex || null, reason: v.reason.trim() })
      : this.data.mode === 'merge'
        ? this.http.post(`${base}/merge`, { sourceStudyId: v.sourceStudyId, reason: v.reason.trim() })
        : this.http.post(`${base}/split`, { seriesIds: [...this.chosen()], reason: v.reason.trim() });
    this.saving.set(true);
    this.error.set(null);
    req$.subscribe({
      next: r => this.ref.close(r),
      error: err => {
        const fields = err.error?.fields ? Object.entries(err.error.fields).map(([f, m]) => `${f}: ${m}`).join('; ') : '';
        this.error.set(fields || err.error?.error || 'The correction could not be applied');
        this.saving.set(false);
      },
    });
  }
}
