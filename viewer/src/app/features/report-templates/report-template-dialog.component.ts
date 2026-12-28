import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ReportTemplate } from '../../core/models/study.model';
import { ReportTemplateService } from '../../core/services/study.service';

export interface ReportTemplateDialogData {
  template?: ReportTemplate;
}

@Component({
    selector: 'app-report-template-dialog',
    imports: [
        ReactiveFormsModule,
        MatButtonModule, MatDialogModule, MatFormFieldModule,
        MatIconModule, MatInputModule, MatProgressSpinnerModule, MatSelectModule,
    ],
    template: `
    <div class="dlg-header">
      <mat-icon>{{ isEdit ? 'edit_note' : 'note_add' }}</mat-icon>
      <h2 mat-dialog-title>{{ isEdit ? 'Edit Template' : 'New Report Template' }}</h2>
    </div>
    <mat-dialog-content>
      <form [formGroup]="form" class="dlg-form" id="tplForm" (ngSubmit)="submit()">
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Template name</mat-label>
          <mat-icon matPrefix>title</mat-icon>
          <input matInput formControlName="name" placeholder="e.g. Standard Brain MRI" autocomplete="off">
          @if (form.controls.name.hasError('required') && form.controls.name.touched) {
            <mat-error>Template name is required</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Modality (optional)</mat-label>
          <mat-select formControlName="modality">
            @for (m of modalityOptions; track m) {
              <mat-option [value]="m">{{ m || 'All modalities' }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Template body</mat-label>
          <textarea matInput formControlName="body" rows="8"
                    placeholder="CLINICAL HISTORY:&#10;&#10;TECHNIQUE:&#10;&#10;FINDINGS:&#10;&#10;IMPRESSION:"></textarea>
          @if (form.controls.body.hasError('required') && form.controls.body.touched) {
            <mat-error>Template body is required</mat-error>
          }
        </mat-form-field>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close [disabled]="saving()">Cancel</button>
      <button mat-flat-button color="primary" form="tplForm" type="submit" [disabled]="form.invalid || saving()">
        @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>save</mat-icon> }
        {{ isEdit ? 'Update' : 'Create' }}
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
    mat-dialog-content { padding: 16px 24px !important; min-width: 440px; }
    .dlg-form { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; }
    .full-width { width: 100%; }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
  `]
})
export class ReportTemplateDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly ref = inject(MatDialogRef<ReportTemplateDialogComponent>);
  private readonly data: ReportTemplateDialogData = inject(MAT_DIALOG_DATA) ?? {};
  private readonly service = inject(ReportTemplateService);
  private readonly snackBar = inject(MatSnackBar);

  readonly saving = signal(false);
  readonly isEdit = !!this.data.template;
  readonly modalityOptions = ['', 'MR', 'CT', 'PT', 'US', 'XR', 'DX', 'NM'];

  readonly form = this.fb.nonNullable.group({
    name:     [this.data.template?.name ?? '', [Validators.required, Validators.maxLength(120)]],
    modality: [this.data.template?.modality ?? ''],
    body:     [this.data.template?.body ?? '', Validators.required],
  });

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true);
    const { name, modality, body } = this.form.getRawValue();
    const req = { name, modality: modality || undefined, body };
    const id = this.data.template?.id;
    const obs = id ? this.service.update(id, req) : this.service.create(req);
    obs.subscribe({
      next: () => {
        this.snackBar.open(id ? 'Template updated' : 'Template created', undefined, { duration: 2000 });
        this.ref.close(true);
      },
      error: () => {
        this.snackBar.open('Save failed', 'Dismiss', { duration: 3000 });
        this.saving.set(false);
      },
    });
  }
}
