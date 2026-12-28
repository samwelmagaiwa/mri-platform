import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';

import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Department } from '../../core/models/study.model';
import { DepartmentService } from '../../core/services/study.service';
import { AddDepartmentDialogComponent } from './add-department-dialog.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';

@Component({
    selector: 'app-departments',
    imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatToolbarModule,
    MatTooltipModule
],
    templateUrl: './departments.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './departments.component.scss'
})
export class DepartmentsComponent implements OnInit {
  private readonly svc = inject(DepartmentService);
  private readonly snack = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);

  readonly departments = signal<Department[]>([]);
  readonly loading = signal(false);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.svc.list().subscribe({
      next: (d) => { this.departments.set(d); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  openAddDialog(): void {
    const ref = this.dialog.open(AddDepartmentDialogComponent, { width: '440px' });
    ref.afterClosed().subscribe((result) => {
      if (result) {
        this.svc.create(result).subscribe({
          next: () => { this.snack.open('Department created', undefined, { duration: 2000 }); this.load(); },
          error: () => this.snack.open('Create failed', 'Dismiss', { duration: 3000 }),
        });
      }
    });
  }

  delete(d: Department): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: `Delete department "${d.name}"?`, danger: true },
      width: '400px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.svc.delete(d.id).subscribe({
        next: () => { this.snack.open('Deleted', undefined, { duration: 2000 }); this.load(); },
        error: () => this.snack.open('Delete failed', 'Dismiss', { duration: 3000 }),
      });
    });
  }
}
