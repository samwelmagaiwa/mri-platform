import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MODALITIES, WorklistEntry } from './scanner-worklist.models';

/** Book an examination: it appears on the scanner's worklist within about 30 seconds. */
@Component({
    selector: 'app-book-exam-dialog',
    imports: [ReactiveFormsModule, MatButtonModule, MatButtonToggleModule, MatDialogModule, MatFormFieldModule,
        MatIconModule, MatInputModule, MatProgressSpinnerModule, MatSelectModule],
    template: `
    <div class="dlg-header"><mat-icon>event_available</mat-icon><h2 mat-dialog-title>Book examination</h2></div>
    <mat-dialog-content>
      <form [formGroup]="form" id="bookForm" (ngSubmit)="submit()" class="grid">
        <mat-form-field subscriptSizing="dynamic" appearance="outline" class="span2">
          <mat-label>Patient ID (MRN)</mat-label>
          <input matInput formControlName="patientId" autocomplete="off" required>
          <mat-hint>Exactly as in the hospital system — scanners copy it into the images</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Family name</mat-label><input matInput formControlName="familyName" autocomplete="off" required>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Given name(s)</mat-label><input matInput formControlName="givenName" autocomplete="off">
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Date of birth</mat-label><input matInput type="date" formControlName="birthDate" [max]="today">
        </mat-form-field>
        <div class="sex">
          <span class="lbl">Sex</span>
          <mat-button-toggle-group formControlName="sex" aria-label="Sex">
            <mat-button-toggle value="F">F</mat-button-toggle>
            <mat-button-toggle value="M">M</mat-button-toggle>
            <mat-button-toggle value="O">Other</mat-button-toggle>
          </mat-button-toggle-group>
        </div>
        <mat-form-field appearance="outline">
          <mat-label>Modality</mat-label>
          <mat-select formControlName="modality" required>
            @for (m of modalities; track m) { <mat-option [value]="m">{{ m }}</mat-option> }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Priority</mat-label>
          <mat-select formControlName="priority">
            <mat-option value="ROUTINE">Routine</mat-option>
            <mat-option value="URGENT">Urgent</mat-option>
            <mat-option value="STAT">STAT</mat-option>
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" class="span2">
          <mat-label>Procedure</mat-label>
          <input matInput formControlName="procedureDescription" placeholder="MRI brain with contrast" required>
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic" appearance="outline">
          <mat-label>Scheduled for</mat-label><input matInput type="datetime-local" formControlName="scheduledStart">
          <mat-hint>Empty = now</mat-hint>
        </mat-form-field>
        <mat-form-field subscriptSizing="dynamic" appearance="outline">
          <mat-label>Scanner AE title</mat-label><input matInput formControlName="stationAet" autocomplete="off">
          <mat-hint>Empty = any scanner of this modality</mat-hint>
        </mat-form-field>
        <mat-form-field appearance="outline" class="span2">
          <mat-label>Referring physician</mat-label><input matInput formControlName="referringPhysician">
        </mat-form-field>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close [disabled]="saving()">Cancel</button>
      <button mat-flat-button color="primary" type="submit" form="bookForm" [disabled]="form.invalid || saving()">
        @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>check</mat-icon> } Book
      </button>
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header { display: flex; align-items: center; gap: 10px; padding: 20px 24px 0;
      mat-icon { color: #327ebd; } h2 { margin: 0; font-size: 1.15rem; font-weight: 600; } }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 16px 24px !important; width: min(640px, 100%); }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; }
    .span2 { grid-column: 1 / -1; }
    .sex { display: flex; align-items: center; gap: 10px; padding-bottom: 20px; .lbl { color: #607d8b; } }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
    @media (max-width: 600px) { .grid { grid-template-columns: 1fr; } mat-dialog-content { padding: 12px 16px !important; } }
  `]
})
export class BookExamDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly http = inject(HttpClient);
  private readonly ref = inject(MatDialogRef<BookExamDialogComponent>);
  private readonly snackBar = inject(MatSnackBar);

  readonly modalities = MODALITIES;
  readonly saving = signal(false);
  readonly today = new Date().toISOString().slice(0, 10);

  readonly form = this.fb.nonNullable.group({
    patientId: ['', [Validators.required, Validators.maxLength(64), Validators.pattern(/^[^\\\s][^\\]*$/)]],
    familyName: ['', [Validators.required, Validators.maxLength(100)]],
    givenName: ['', Validators.maxLength(100)],
    birthDate: [''],
    sex: [''],
    modality: ['MR', Validators.required],
    priority: ['ROUTINE'],
    procedureDescription: ['', [Validators.required, Validators.maxLength(255)]],
    scheduledStart: [''],
    stationAet: ['', Validators.maxLength(16)],
    referringPhysician: ['', Validators.maxLength(255)],
  });

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.http.post<WorklistEntry>('/api/v1/scanner-worklist', {
      patientId: v.patientId.trim(), familyName: v.familyName.trim(), givenName: v.givenName.trim() || null,
      birthDate: v.birthDate || null, sex: v.sex || null, modality: v.modality, priority: v.priority,
      procedureDescription: v.procedureDescription.trim(),
      scheduledStart: v.scheduledStart ? new Date(v.scheduledStart).toISOString() : null,
      stationAet: v.stationAet.trim() || null, referringPhysician: v.referringPhysician.trim() || null,
    }).subscribe({
      next: e => {
        this.snackBar.open(`Booked — accession ${e.accessionNumber}. Visible to scanners within ~30 s.`, 'OK', { duration: 6000 });
        this.ref.close(e);
      },
      error: err => {
        const fields = err.error?.fields ? Object.entries(err.error.fields).map(([f, m]) => `${f}: ${m}`).join('; ') : '';
        this.snackBar.open(fields || err.error?.error || 'Could not book the examination', 'Dismiss', { panelClass: 'snack-error' });
        this.saving.set(false);
      },
    });
  }
}
