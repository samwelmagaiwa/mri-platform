import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { CriticalResult } from './critical-results.models';

/** Document a phone / in-person handover. Read-back by the clinician is required. */
@Component({
    selector: 'app-record-call-dialog',
    imports: [ReactiveFormsModule, MatButtonModule, MatCheckboxModule, MatDialogModule, MatFormFieldModule,
        MatIconModule, MatInputModule],
    template: `
    <h2 mat-dialog-title>Record direct communication</h2>
    <mat-dialog-content>
      <p class="finding"><strong>{{ data.severity }}</strong> — {{ data.finding }}</p>
      <form [formGroup]="form" id="callForm" (ngSubmit)="submit()" class="form">
        <mat-form-field appearance="outline">
          <mat-label>Clinician who received it</mat-label>
          <input matInput formControlName="receivedBy" required>
        </mat-form-field>
        <mat-checkbox formControlName="readBackConfirmed">The clinician read the finding back to me</mat-checkbox>
        <mat-form-field appearance="outline">
          <mat-label>Notes (optional)</mat-label>
          <textarea matInput formControlName="notes" rows="2" placeholder="Phoned ED ext. 2214 at 14:05"></textarea>
        </mat-form-field>
        @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" type="submit" form="callForm"
              [disabled]="form.invalid || !form.controls.readBackConfirmed.value || saving()">
        <mat-icon>done_all</mat-icon> Close the loop
      </button>
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    mat-dialog-content { width: min(520px, 100%); }
    .finding { background: #fff3e0; padding: 10px 12px; border-radius: 4px; margin: 0 0 12px; }
    .form { display: flex; flex-direction: column; gap: 8px; }
    .err { color: #c62828; background: #ffebee; padding: 8px 10px; border-radius: 4px; }
  `]
})
export class RecordCallDialogComponent {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  private readonly ref = inject(MatDialogRef<RecordCallDialogComponent>);
  readonly data: CriticalResult = inject(MAT_DIALOG_DATA);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    receivedBy: [this.data.recipientName, [Validators.required, Validators.maxLength(255)]],
    readBackConfirmed: [false],
    notes: ['', Validators.maxLength(1000)],
  });

  submit(): void {
    const v = this.form.getRawValue();
    if (!v.readBackConfirmed) return;
    this.saving.set(true);
    this.http.post<CriticalResult>(`/api/v1/critical-results/${this.data.id}/verbal-acknowledgement`, {
      receivedBy: v.receivedBy.trim(), readBackConfirmed: true, notes: v.notes.trim() || null,
    }).subscribe({
      next: r => this.ref.close(r),
      error: err => { this.error.set(err.error?.error ?? 'Could not record the call'); this.saving.set(false); },
    });
  }
}
