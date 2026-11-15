import {
  Component,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatCardModule } from '@angular/material/card';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDividerModule } from '@angular/material/divider';
import { MatTableModule } from '@angular/material/table';
import { MatChipsModule } from '@angular/material/chips';
import { AnalysisService } from '../../core/services/analysis.service';
import { ModelVersion } from '../../core/models/analysis.model';

@Component({
  selector: 'app-model-versions',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    MatCardModule,
    MatInputModule,
    MatFormFieldModule,
    MatIconModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatTooltipModule,
    MatDividerModule,
    MatTableModule,
    MatChipsModule,
  ],
  templateUrl: './model-versions.component.html',
  styleUrl: './model-versions.component.scss',
})
export class ModelVersionsComponent implements OnInit {
  private readonly service = inject(AnalysisService);
  private readonly fb = inject(FormBuilder);
  private readonly snackBar = inject(MatSnackBar);

  readonly models = signal<ModelVersion[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly showForm = signal(false);

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(100)]],
    version: ['', [Validators.required, Validators.maxLength(50)]],
    description: [''],
  });

  ngOnInit(): void {
    this.load();
  }

  private load(): void {
    this.loading.set(true);
    this.service.listModelVersions().subscribe({
      next: (list) => {
        this.models.set(list);
        this.loading.set(false);
      },
      error: () => {
        this.snackBar.open('Failed to load model versions', 'Dismiss', { panelClass: 'snack-error' });
        this.loading.set(false);
      },
    });
  }

  register(): void {
    if (this.form.invalid) return;
    this.saving.set(true);
    const { name, version, description } = this.form.getRawValue();
    this.service.createModelVersion({ name, version, description }).subscribe({
      next: () => {
        this.saving.set(false);
        this.showForm.set(false);
        this.form.reset();
        this.snackBar.open(`Model "${name}" v${version} registered`, 'OK', { panelClass: 'snack-success' });
        this.load();
      },
      error: (err) => {
        this.snackBar.open(err.error?.error ?? 'Failed to register model', 'Dismiss', { panelClass: 'snack-error' });
        this.saving.set(false);
      },
    });
  }

  approve(id: string): void {
    if (!confirm('Approve this model for clinical inference? Only APPROVED models can be used in analysis.')) return;
    this.service.updateModelStatus(id, 'APPROVED').subscribe({
      next: () => {
        this.snackBar.open('Model status updated to APPROVED', 'OK', { panelClass: 'snack-success' });
        this.load();
      },
      error: (err) => this.snackBar.open(err.error?.error ?? 'Failed to approve model', 'Dismiss', { panelClass: 'snack-error' }),
    });
  }

  retire(id: string): void {
    if (!confirm('Retire this model? It will no longer be available for inference.')) return;
    this.service.updateModelStatus(id, 'RETIRED').subscribe({
      next: () => {
        this.snackBar.open('Model has been retired', 'OK');
        this.load();
      },
      error: (err) => this.snackBar.open(err.error?.error ?? 'Failed to retire model', 'Dismiss', { panelClass: 'snack-error' }),
    });
  }
}
