import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { signal } from '@angular/core';
import { AnalysisService } from '../../core/services/analysis.service';

@Component({
    selector: 'app-register-model-dialog',
    imports: [
        ReactiveFormsModule,
        MatButtonModule, MatDialogModule, MatFormFieldModule,
        MatIconModule, MatInputModule, MatProgressSpinnerModule,
    ],
    template: `
    <div class="dlg-header">
      <mat-icon>cloud_upload</mat-icon>
      <h2 mat-dialog-title>Register Model Version</h2>
    </div>
    <mat-dialog-content>
      <form [formGroup]="form" class="dlg-form" id="regForm" (ngSubmit)="submit()">
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Model identifier</mat-label>
          <mat-icon matPrefix>memory</mat-icon>
          <input matInput formControlName="name" placeholder="e.g. brain-tumour-seg" autocomplete="off">
          @if (form.controls.name.hasError('required') && form.controls.name.touched) {
            <mat-error>Model identifier is required</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Version</mat-label>
          <mat-icon matPrefix>sell</mat-icon>
          <input matInput formControlName="version" placeholder="e.g. 1.0.0" autocomplete="off">
          @if (form.controls.version.hasError('required') && form.controls.version.touched) {
            <mat-error>Version is required</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Architecture &amp; documentation</mat-label>
          <textarea matInput formControlName="description" rows="3"
                    placeholder="Architecture, training dataset, known limitations…"></textarea>
        </mat-form-field>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close [disabled]="saving()">Cancel</button>
      <button mat-flat-button color="primary" form="regForm" type="submit" [disabled]="form.invalid || saving()">
        @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>check</mat-icon> }
        Register
      </button>
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header {
      display: flex; align-items: center; gap: 10px;
      padding: 20px 24px 0;
      mat-icon { color: #327ebd; font-size: 26px; width: 26px; height: 26px; }
      h2 { margin: 0; font-size: 1.15rem; font-weight: 600; color: #263238; }
    }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 16px 24px !important; }
    .dlg-form { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; }
    .full-width { width: 100%; }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
  `]
})
export class RegisterModelDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly ref = inject(MatDialogRef<RegisterModelDialogComponent>);
  private readonly service = inject(AnalysisService);
  private readonly snackBar = inject(MatSnackBar);

  readonly saving = signal(false);

  readonly form = this.fb.nonNullable.group({
    name:        ['', [Validators.required, Validators.maxLength(100)]],
    version:     ['', [Validators.required, Validators.maxLength(50)]],
    description: [''],
  });

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true);
    const { name, version, description } = this.form.getRawValue();
    this.service.createModelVersion({ name, version, description }).subscribe({
      next: () => {
        this.snackBar.open(`Model "${name}" v${version} registered`, 'OK', { panelClass: 'snack-success' });
        this.ref.close(true);
      },
      error: (err) => {
        this.snackBar.open(err.error?.error ?? 'Failed to register model', 'Dismiss', { panelClass: 'snack-error' });
        this.saving.set(false);
      },
    });
  }
}
