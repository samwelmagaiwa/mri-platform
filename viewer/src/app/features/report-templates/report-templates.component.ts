import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';

import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { ReportTemplate } from '../../core/models/study.model';
import { ReportTemplateService } from '../../core/services/study.service';
import { AuthService } from '../../core/auth/auth.service';
import { ReportTemplateDialogComponent } from './report-template-dialog.component';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';

@Component({
    selector: 'app-report-templates',
    imports: [
    MatButtonModule,
    MatCardModule,
    MatChipsModule,
    MatDialogModule,
    MatIconModule,
    MatSnackBarModule,
    MatToolbarModule,
    MatTooltipModule,
    MatProgressBarModule
],
    templateUrl: './report-templates.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './report-templates.component.scss'
})
export class ReportTemplatesComponent implements OnInit {
  private readonly service = inject(ReportTemplateService);
  private readonly snackBar = inject(MatSnackBar);
  readonly auth = inject(AuthService);
  private readonly dialog = inject(MatDialog);

  readonly templates = signal<ReportTemplate[]>([]);
  readonly loading = signal(false);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.service.list().subscribe({
      next: (t) => { this.templates.set(t); this.loading.set(false); },
      error: () => this.loading.set(false),
    });
  }

  openCreateDialog(): void {
    this.dialog.open(ReportTemplateDialogComponent, { width: '520px', data: {} })
      .afterClosed().subscribe((ok) => { if (ok) this.load(); });
  }

  openEditDialog(t: ReportTemplate): void {
    this.dialog.open(ReportTemplateDialogComponent, { width: '520px', data: { template: t } })
      .afterClosed().subscribe((ok) => { if (ok) this.load(); });
  }

  delete(t: ReportTemplate): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: `Delete template "${t.name}"?`, danger: true },
      width: '400px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.service.delete(t.id).subscribe({
        next: () => { this.snackBar.open('Deleted', undefined, { duration: 2000 }); this.load(); },
        error: () => this.snackBar.open('Delete failed', 'Dismiss', { duration: 3000 }),
      });
    });
  }
}
