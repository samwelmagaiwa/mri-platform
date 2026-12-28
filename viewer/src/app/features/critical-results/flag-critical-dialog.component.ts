import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { FlagResult, SEVERITIES } from './critical-results.models';

export interface FlagCriticalData {
  studyId: string;
  patientLabel?: string;
}

/**
 * Flag a critical result. After saving, the dialog shows whether the clinician was really
 * notified; if not, it tells the radiologist to phone now — it never pretends.
 */
@Component({
    selector: 'app-flag-critical-dialog',
    imports: [ReactiveFormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule,
        MatProgressSpinnerModule, MatRadioModule],
    template: `
    <div class="dlg-header"><mat-icon>priority_high</mat-icon>
      <div><h2 mat-dialog-title>Flag critical result</h2>
        @if (data.patientLabel) { <span class="sub">{{ data.patientLabel }}</span> }</div>
    </div>
    <mat-dialog-content>
      @if (result(); as r) {
        <div class="outcome" [class.warn]="!r.notified" role="status">
          <mat-icon>{{ r.notified ? 'mark_email_read' : 'phone_in_talk' }}</mat-icon>
          <div>
            <strong>{{ r.notified ? 'Clinician notified' : 'Clinician NOT notified automatically' }}</strong>
            <p>{{ r.notificationDetail }}</p>
            @if (!r.notified) {
              <p>Phone <strong>{{ r.result.recipientName }}</strong>
                @if (r.result.recipientPhone) { on <strong>{{ r.result.recipientPhone }}</strong> } now, then record the call
                on the Critical Results page (with read-back).</p>
            }
          </div>
        </div>
      } @else {
        <form [formGroup]="form" id="flagForm" (ngSubmit)="submit()" class="form">
          <mat-radio-group formControlName="severity" class="sev" aria-label="Severity">
            @for (s of severities; track s.value) {
              <mat-radio-button [value]="s.value"><strong>{{ s.label }}</strong> <span class="hint">{{ s.hint }}</span></mat-radio-button>
            }
          </mat-radio-group>
          <mat-form-field appearance="outline">
            <mat-label>Finding</mat-label>
            <textarea matInput formControlName="finding" rows="3" required
                      placeholder="Large right tension pneumothorax with mediastinal shift"></textarea>
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Clinician to reach</mat-label>
            <input matInput formControlName="recipientName" required placeholder="Dr. Asha Juma (Emergency)">
          </mat-form-field>
          <div class="row">
            <mat-form-field subscriptSizing="dynamic" appearance="outline">
              <mat-label>Email</mat-label><input matInput type="email" formControlName="recipientEmail">
              <mat-hint>Gets a link to acknowledge</mat-hint>
            </mat-form-field>
            <mat-form-field subscriptSizing="dynamic" appearance="outline">
              <mat-label>Phone</mat-label><input matInput type="tel" formControlName="recipientPhone">
              <mat-hint>Shown on escalations</mat-hint>
            </mat-form-field>
          </div>
          @if (error()) { <div class="err" role="alert">{{ error() }}</div> }
        </form>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (result()) {
        <button mat-flat-button color="primary" [mat-dialog-close]="result()">Done</button>
      } @else {
        <button mat-stroked-button mat-dialog-close [disabled]="saving()">Cancel</button>
        <button mat-flat-button color="warn" type="submit" form="flagForm" [disabled]="form.invalid || saving()">
          @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>flag</mat-icon> } Flag and notify
        </button>
      }
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header { display: flex; align-items: center; gap: 10px; padding: 20px 24px 0;
      mat-icon { color: #e53935; font-size: 28px; width: 28px; height: 28px; }
      h2 { margin: 0; font-size: 1.15rem; font-weight: 600; } .sub { color: #78909c; font-size: .8rem; } }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 16px 24px !important; width: min(600px, 100%); }
    .form { display: flex; flex-direction: column; gap: 4px; }
    .sev { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; .hint { color: #78909c; font-size: .8rem; } }
    .row { display: flex; gap: 12px; mat-form-field { flex: 1; min-width: 0; } }
    .err { color: #c62828; background: #ffebee; padding: 8px 10px; border-radius: 4px; }
    .outcome { display: flex; gap: 12px; padding: 14px; border-radius: 6px; background: #e8f5e9; color: #1b5e20;
      p { margin: 4px 0 0; } &.warn { background: #fff3e0; color: #bf360c; } }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
    @media (max-width: 600px) { .row { flex-direction: column; gap: 0; } mat-dialog-content { padding: 12px 16px !important; } }
  `]
})
export class FlagCriticalDialogComponent {
  private readonly http = inject(HttpClient);
  private readonly fb = inject(FormBuilder);
  readonly ref = inject(MatDialogRef<FlagCriticalDialogComponent>);
  readonly data: FlagCriticalData = inject(MAT_DIALOG_DATA);

  readonly severities = SEVERITIES;
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly result = signal<FlagResult | null>(null);

  readonly form = this.fb.nonNullable.group({
    severity: ['CRITICAL', Validators.required],
    finding: ['', [Validators.required, Validators.maxLength(2000)]],
    recipientName: ['', [Validators.required, Validators.maxLength(255)]],
    recipientEmail: ['', [Validators.email, Validators.maxLength(255)]],
    recipientPhone: ['', [Validators.maxLength(40), Validators.pattern(/^[+0-9 ()-]*$/)]],
  });

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    const v = this.form.getRawValue();
    this.saving.set(true);
    this.error.set(null);
    this.http.post<FlagResult>(`/api/v1/studies/${this.data.studyId}/critical-results`, {
      severity: v.severity, finding: v.finding.trim(), recipientName: v.recipientName.trim(),
      recipientEmail: v.recipientEmail.trim() || null, recipientPhone: v.recipientPhone.trim() || null,
    }).subscribe({
      next: r => { this.result.set(r); this.saving.set(false); this.ref.disableClose = true; },
      error: err => {
        const fields = err.error?.fields ? Object.entries(err.error.fields).map(([f, m]) => `${f}: ${m}`).join('; ') : '';
        this.error.set(fields || err.error?.error || 'Could not flag the result');
        this.saving.set(false);
      },
    });
  }
}
