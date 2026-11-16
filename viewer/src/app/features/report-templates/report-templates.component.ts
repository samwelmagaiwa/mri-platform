import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ReportTemplate } from '../../core/models/study.model';
import { ReportTemplateService } from '../../core/services/study.service';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-report-templates',
  standalone: true,
  imports: [
    CommonModule, ReactiveFormsModule,
    MatButtonModule, MatCardModule, MatChipsModule, MatDialogModule,
    MatFormFieldModule, MatIconModule, MatInputModule, MatSelectModule,
    MatSnackBarModule, MatToolbarModule, MatTooltipModule, MatProgressBarModule,
  ],
  templateUrl: './report-templates.component.html',
  styleUrl: './report-templates.component.scss',
})
export class ReportTemplatesComponent implements OnInit {
  private readonly service = inject(ReportTemplateService);
  private readonly snackBar = inject(MatSnackBar);
  readonly auth = inject(AuthService);
  private readonly fb = inject(FormBuilder);

  readonly templates = signal<ReportTemplate[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly editingId = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    name:     ['', [Validators.required, Validators.maxLength(120)]],
    modality: [''],
    body:     ['', Validators.required],
  });

  readonly modalityOptions = ['', 'MR', 'CT', 'PT', 'US', 'XR', 'DX', 'NM'];

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.service.list().subscribe({
      next: (t) => { this.templates.set(t); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  startEdit(t: ReportTemplate): void {
    this.editingId.set(t.id);
    this.form.setValue({ name: t.name, modality: t.modality ?? '', body: t.body });
  }

  cancelEdit(): void {
    this.editingId.set(null);
    this.form.reset();
  }

  save(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true);
    const { name, modality, body } = this.form.getRawValue();
    const req = { name, modality: modality || undefined, body };
    const id = this.editingId();
    const obs = id ? this.service.update(id, req) : this.service.create(req);
    obs.subscribe({
      next: () => {
        this.snackBar.open(id ? 'Template updated' : 'Template created', undefined, { duration: 2000 });
        this.saving.set(false);
        this.cancelEdit();
        this.load();
      },
      error: (e) => {
        this.snackBar.open(e?.error?.message || 'Save failed', 'Dismiss', { duration: 4000 });
        this.saving.set(false);
      },
    });
  }

  delete(t: ReportTemplate): void {
    if (!confirm(`Delete template "${t.name}"?`)) return;
    this.service.delete(t.id).subscribe({
      next: () => { this.snackBar.open('Deleted', undefined, { duration: 2000 }); this.load(); },
      error: () => this.snackBar.open('Delete failed', 'Dismiss', { duration: 3000 }),
    });
  }
}
