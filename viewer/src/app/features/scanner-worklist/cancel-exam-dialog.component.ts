import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { WorklistEntry, displayName } from './scanner-worklist.models';

export interface CancelExamDialogData {
  entry: WorklistEntry;
}

/** Collects a mandatory cancellation reason before removing an exam from the scanner worklist. */
@Component({
    selector: 'app-cancel-exam-dialog',
    imports: [ReactiveFormsModule, MatButtonModule, MatDialogModule,
        MatFormFieldModule, MatIconModule, MatInputModule],
    template: `
    <!-- coloured top banner -->
    <div class="banner">
      <div class="banner-icon"><mat-icon>cancel_schedule_send</mat-icon></div>
      <div class="banner-text">
        <p class="banner-label">Cancel examination</p>
        <p class="banner-patient">{{ patientLabel }}</p>
        <p class="banner-acc">{{ data.entry.accessionNumber }}</p>
      </div>
    </div>

    <mat-dialog-content>
      <p class="warn-note">
        <mat-icon class="warn-icon">warning_amber</mat-icon>
        The scanner will remove this exam from its worklist within&nbsp;30&nbsp;seconds.
        The reason is kept permanently in the audit record.
      </p>

      <form [formGroup]="form" id="cancelForm" (ngSubmit)="confirm()">
        <mat-form-field appearance="outline" class="reason-field">
          <mat-label>Reason for cancellation</mat-label>
          <textarea matInput formControlName="reason" cdkTextareaAutosize
                    cdkAutosizeMinRows="3" cdkAutosizeMaxRows="6"
                    placeholder="e.g. Patient declined, exam already done, wrong order…"
                    autocomplete="off"></textarea>
          <mat-hint align="end">{{ form.value.reason?.length ?? 0 }}&nbsp;/ 300</mat-hint>
          @if (form.controls.reason.invalid && form.controls.reason.touched) {
            <mat-error>At least 3 characters required</mat-error>
          }
        </mat-form-field>
      </form>
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close cdkFocusInitial>Keep</button>
      <button mat-flat-button class="cancel-btn" form="cancelForm" type="submit"
              [disabled]="form.invalid">
        <mat-icon>cancel</mat-icon>
        Cancel exam
      </button>
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    /* ── Banner ─────────────────────────────────────────────────────── */
    .banner {
      display: flex;
      align-items: flex-start;
      gap: 16px;
      padding: 24px 24px 20px;
      background: linear-gradient(135deg, #c62828 0%, #b71c1c 60%, #7f0000 100%);
      border-radius: 12px 12px 0 0;
      color: #fff;
    }
    .banner-icon {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 48px;
      height: 48px;
      background: rgba(255,255,255,.18);
      border-radius: 12px;
      flex: none;
      mat-icon { font-size: 28px; width: 28px; height: 28px; }
    }
    .banner-text { display: flex; flex-direction: column; gap: 2px; }
    .banner-label { margin: 0; font-size: .78rem; font-weight: 500; letter-spacing: .08em; text-transform: uppercase; opacity: .8; }
    .banner-patient { margin: 0; font-size: 1.15rem; font-weight: 700; line-height: 1.3; }
    .banner-acc { margin: 0; font-size: .85rem; opacity: .75; font-family: 'Roboto Mono', monospace; }

    /* ── Content ─────────────────────────────────────────────────────── */
    mat-dialog-content { padding-top: 20px !important; }

    .warn-note {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      margin: 0 0 20px;
      padding: 12px 14px;
      background: #fff3e0;
      border: 1px solid #ffb74d;
      border-radius: 8px;
      font-size: .875rem;
      line-height: 1.5;
      color: #bf360c;
    }
    .warn-icon { font-size: 20px; width: 20px; height: 20px; flex: none; color: #e65100; margin-top: 1px; }

    .reason-field { width: 100%; }

    /* ── Actions ─────────────────────────────────────────────────────── */
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 10px; }

    .cancel-btn {
      background: #c62828 !important;
      color: #fff !important;
      mat-icon { font-size: 18px; width: 18px; height: 18px; }
    }
    .cancel-btn:disabled { background: #bdbdbd !important; }
  `]
})
export class CancelExamDialogComponent {
  readonly data = inject<CancelExamDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<CancelExamDialogComponent>);
  private readonly fb = inject(FormBuilder);

  readonly patientLabel = displayName(this.data.entry.patientName);

  readonly form = this.fb.group({
    reason: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(300)]],
  });

  confirm(): void {
    if (this.form.invalid) return;
    this.ref.close(this.form.value.reason!.trim());
  }
}
