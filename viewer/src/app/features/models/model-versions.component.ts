import {
  Component,
  OnInit,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import {
  NbCardModule,
  NbInputModule,
  NbFormFieldModule,
  NbIconModule,
  NbButtonModule,
  NbSpinnerModule,
  NbBadgeModule,
  NbToastrService,
  NbTooltipModule,
} from '@nebular/theme';
import { AnalysisService } from '../../core/services/analysis.service';
import { ModelVersion } from '../../core/models/analysis.model';

@Component({
  selector: 'app-model-versions',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    NbCardModule,
    NbInputModule,
    NbFormFieldModule,
    NbIconModule,
    NbButtonModule,
    NbSpinnerModule,
    NbBadgeModule,
    NbTooltipModule,
  ],
  templateUrl: './model-versions.component.html',
  styleUrl: './model-versions.component.scss',
})
export class ModelVersionsComponent implements OnInit {
  private readonly service = inject(AnalysisService);
  private readonly fb = inject(FormBuilder);
  private readonly toastr = inject(NbToastrService);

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
        this.toastr.danger('Failed to load model versions', 'Error');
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
        this.toastr.success(`Model "${name}" v${version} registered`, 'Model Registered');
        this.load();
      },
      error: (err) => {
        this.toastr.danger(err.error?.error ?? 'Failed to register model', 'Registration Error');
        this.saving.set(false);
      },
    });
  }

  approve(id: string): void {
    if (!confirm('Approve this model for clinical inference? Only APPROVED models can be used in analysis.')) return;
    this.service.updateModelStatus(id, 'APPROVED').subscribe({
      next: () => {
        this.toastr.success('Model status updated to APPROVED', 'Model Approved');
        this.load();
      },
      error: (err) => this.toastr.danger(err.error?.error ?? 'Failed to approve model', 'Action Error'),
    });
  }

  retire(id: string): void {
    if (!confirm('Retire this model? It will no longer be available for inference.')) return;
    this.service.updateModelStatus(id, 'RETIRED').subscribe({
      next: () => {
        this.toastr.info('Model has been retired', 'Model Retired');
        this.load();
      },
      error: (err) => this.toastr.danger(err.error?.error ?? 'Failed to retire model', 'Action Error'),
    });
  }
}
