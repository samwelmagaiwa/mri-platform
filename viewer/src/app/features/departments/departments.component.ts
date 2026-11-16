import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Department } from '../../core/models/study.model';
import { DepartmentService } from '../../core/services/study.service';

@Component({
  selector: 'app-departments',
  standalone: true,
  imports: [
    CommonModule, ReactiveFormsModule,
    MatButtonModule, MatCardModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatProgressBarModule,
    MatToolbarModule, MatTooltipModule,
  ],
  templateUrl: './departments.component.html',
  styleUrl: './departments.component.scss',
})
export class DepartmentsComponent implements OnInit {
  private readonly svc = inject(DepartmentService);
  private readonly snack = inject(MatSnackBar);
  private readonly fb = inject(FormBuilder);

  readonly departments = signal<Department[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(80)]],
  });

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.svc.list().subscribe({
      next: (d) => { this.departments.set(d); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  create(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true);
    this.svc.create(this.form.getRawValue().name).subscribe({
      next: () => {
        this.snack.open('Department created', undefined, { duration: 2000 });
        this.form.reset();
        this.saving.set(false);
        this.load();
      },
      error: () => { this.snack.open('Create failed', 'Dismiss', { duration: 3000 }); this.saving.set(false); },
    });
  }

  delete(d: Department): void {
    if (!confirm(`Delete department "${d.name}"?`)) return;
    this.svc.delete(d.id).subscribe({
      next: () => { this.snack.open('Deleted', undefined, { duration: 2000 }); this.load(); },
      error: () => this.snack.open('Delete failed', 'Dismiss', { duration: 3000 }),
    });
  }
}
