import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

@Component({
    selector: 'app-add-department-dialog',
    imports: [
        ReactiveFormsModule,
        MatButtonModule, MatDialogModule, MatFormFieldModule,
        MatIconModule, MatInputModule,
    ],
    template: `
    <div class="dlg-header">
      <mat-icon>business</mat-icon>
      <h2 mat-dialog-title>Add Department</h2>
    </div>
    <mat-dialog-content>
      <form [formGroup]="form" class="dlg-form" (ngSubmit)="submit()">
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Department name</mat-label>
          <input matInput formControlName="name" placeholder="e.g. Radiology" autocomplete="off">
          <mat-error>Name is required</mat-error>
        </mat-form-field>
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Code</mat-label>
          <input matInput formControlName="code" placeholder="e.g. RAD" autocomplete="off">
          <mat-error>Code is required</mat-error>
        </mat-form-field>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close>Cancel</button>
      <button mat-flat-button color="primary" (click)="submit()">
        <mat-icon>add</mat-icon> Add Department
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
export class AddDepartmentDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly ref = inject(MatDialogRef<AddDepartmentDialogComponent>);

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(80)]],
    code: ['', [Validators.required, Validators.maxLength(20)]],
  });

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.ref.close(this.form.getRawValue());
  }
}
