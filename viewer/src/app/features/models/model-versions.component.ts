import {
  Component,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { AnalysisService } from '../../core/services/analysis.service';
import { ModelVersion } from '../../core/models/analysis.model';

@Component({
  selector: 'app-model-versions',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  templateUrl: './model-versions.component.html',
  styleUrl: './model-versions.component.scss',
})
export class ModelVersionsComponent implements OnInit {
  private readonly service = inject(AnalysisService);
  private readonly fb = inject(FormBuilder);

  readonly models = signal<ModelVersion[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly successMsg = signal<string | null>(null);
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
        this.error.set('Failed to load model versions.');
        this.loading.set(false);
      },
    });
  }

  register(): void {
    if (this.form.invalid) return;
    this.saving.set(true);
    this.error.set(null);
    const { name, version, description } = this.form.getRawValue();
    this.service.createModelVersion({ name, version, description }).subscribe({
      next: () => {
        this.saving.set(false);
        this.showForm.set(false);
        this.form.reset();
        this.flash('Model version registered.');
        this.load();
      },
      error: (err) => {
        this.error.set(err.error?.error ?? 'Failed to register model version.');
        this.saving.set(false);
      },
    });
  }

  approve(id: string): void {
    if (!confirm('Approve this model for inference? Only APPROVED models can be used in clinical analysis.')) return;
    this.service.updateModelStatus(id, 'APPROVED').subscribe({
      next: () => { this.flash('Model approved.'); this.load(); },
      error: (err) => this.error.set(err.error?.error ?? 'Failed to approve model.'),
    });
  }

  retire(id: string): void {
    if (!confirm('Retire this model? It will no longer be available for inference.')) return;
    this.service.updateModelStatus(id, 'RETIRED').subscribe({
      next: () => { this.flash('Model retired.'); this.load(); },
      error: (err) => this.error.set(err.error?.error ?? 'Failed to retire model.'),
    });
  }

  private flash(msg: string): void {
    this.successMsg.set(msg);
    setTimeout(() => this.successMsg.set(null), 3000);
  }
}
