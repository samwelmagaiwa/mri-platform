import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { DicomWebTokenService } from '../../core/services/dicomweb-token.service';
import { DicomWebToken, IssuedDicomWebToken } from '../../core/models/dicomweb-token.model';

/**
 * 3D Slicer access — the DICOMweb endpoint plus personal tokens for Slicer's
 * DICOMweb browser. A new token's secret is shown once, right after creation.
 */
@Component({
    selector: 'app-slicer-access',
    imports: [CommonModule, ReactiveFormsModule, MatButtonModule, MatIconModule, MatInputModule,
        MatFormFieldModule, MatSelectModule, MatToolbarModule, MatTooltipModule,
        MatProgressBarModule, MatDialogModule],
    templateUrl: './slicer-access.component.html',
    changeDetection: ChangeDetectionStrategy.Eager,
    styleUrl: './slicer-access.component.scss'
})
export class SlicerAccessComponent implements OnInit {
  private readonly tokens = inject(DicomWebTokenService);
  private readonly clipboard = inject(Clipboard);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);

  /** Generic endpoint used by the slicer:// protocol handler (passes token as query param). */
  readonly endpoint = this.tokens.dicomWebEndpoint;

  /** Full token-in-path URL for Slicer's DICOMweb Browser (no header support there). */
  browserUrl(secret: string): string {
    return `${window.location.origin}/api/v1/dicomweb-token/${secret}`;
  }
  readonly lifetimes = [7, 30, 90];

  readonly list = signal<DicomWebToken[]>([]);
  readonly issued = signal<IssuedDicomWebToken | null>(null);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly form = inject(FormBuilder).nonNullable.group({
    name: ['', [Validators.required, Validators.maxLength(60)]],
    expiresInDays: [30, Validators.required],
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.tokens.list().subscribe({
      next: (rows) => { this.list.set(rows); this.loading.set(false); },
      error: (e: HttpErrorResponse) => { this.error.set(this.message(e)); this.loading.set(false); },
    });
  }

  create(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    const { name, expiresInDays } = this.form.getRawValue();
    this.tokens.create({ name: name.trim(), expiresInDays }).subscribe({
      next: (res) => {
        this.issued.set(res);
        this.form.reset({ name: '', expiresInDays: 30 });
        this.saving.set(false);
        this.load();
      },
      error: (e: HttpErrorResponse) => {
        this.snackBar.open(this.message(e), 'Dismiss', { duration: 5000 });
        this.saving.set(false);
      },
    });
  }

  revoke(t: DicomWebToken): void {
    this.dialog.open(ConfirmDialogComponent, {
      data: { message: `Revoke "${t.name}"? 3D Slicer using it will lose access immediately.`, danger: true },
      width: '420px',
    }).afterClosed().subscribe(ok => {
      if (!ok) return;
      this.tokens.revoke(t.id).subscribe({
        next: () => {
          if (this.issued()?.token.id === t.id) this.issued.set(null);
          this.snackBar.open('Token revoked', undefined, { duration: 2000 });
          this.load();
        },
        error: (e: HttpErrorResponse) => this.snackBar.open(this.message(e), 'Dismiss', { duration: 5000 }),
      });
    });
  }

  copy(value: string, label: string): void {
    this.clipboard.copy(value);
    this.snackBar.open(`${label} copied`, undefined, { duration: 1800 });
  }

  /** Hide the secret for good once the user has stored it. */
  dismissIssued(): void {
    this.issued.set(null);
  }

  private message(e: HttpErrorResponse): string {
    return e.error?.message || e.error?.detail || `Request failed (${e.status})`;
  }
}
