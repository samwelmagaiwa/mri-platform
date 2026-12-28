import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { UserService } from '../../core/services/user.service';
import { UserSummary } from '../../core/models/user.model';

@Component({
    selector: 'app-add-user-dialog',
    imports: [
        ReactiveFormsModule,
        MatButtonModule, MatChipsModule, MatDialogModule, MatFormFieldModule,
        MatIconModule, MatInputModule, MatProgressSpinnerModule,
    ],
    template: `
    <div class="dlg-header">
      <mat-icon>person_add</mat-icon>
      <h2 mat-dialog-title>Register New User</h2>
    </div>
    <mat-dialog-content>
      <form [formGroup]="form" class="dlg-form" id="userForm" (ngSubmit)="submit()">
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Username</mat-label>
          <mat-icon matPrefix>badge</mat-icon>
          <input matInput formControlName="username" placeholder="e.g. jdoe" autocomplete="off">
          @if (form.controls.username.hasError('required') && form.controls.username.touched) {
            <mat-error>Username is required</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Email</mat-label>
          <mat-icon matPrefix>email</mat-icon>
          <input matInput formControlName="email" type="email" placeholder="e.g. jdoe@mnh.go.tz" autocomplete="off">
          @if (form.controls.email.hasError('required') && form.controls.email.touched) {
            <mat-error>Email is required</mat-error>
          }
          @if (form.controls.email.hasError('email') && form.controls.email.touched) {
            <mat-error>Enter a valid email</mat-error>
          }
        </mat-form-field>
        <mat-form-field appearance="outline" class="full-width">
          <mat-label>Password</mat-label>
          <mat-icon matPrefix>lock</mat-icon>
          <input matInput formControlName="password" type="password" placeholder="Min 12 characters" autocomplete="new-password">
          @if (form.controls.password.hasError('required') && form.controls.password.touched) {
            <mat-error>Password is required</mat-error>
          }
          @if (form.controls.password.hasError('minlength') && form.controls.password.touched) {
            <mat-error>Minimum 12 characters</mat-error>
          }
        </mat-form-field>
        <div class="role-section">
          <span class="role-label">Roles</span>
          <div class="role-chips">
            @for (role of availableRoles; track role) {
              <button type="button" class="role-chip" [class.selected]="isRoleSelected(role)"
                      (click)="toggleRole(role)">{{ role }}</button>
            }
          </div>
        </div>
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-stroked-button mat-dialog-close [disabled]="saving()">Cancel</button>
      <button mat-flat-button color="primary" form="userForm" type="submit" [disabled]="form.invalid || saving()">
        @if (saving()) { <mat-spinner diameter="16"></mat-spinner> } @else { <mat-icon>person_add</mat-icon> }
        Create User
      </button>
    </mat-dialog-actions>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .dlg-header {
      display: flex; align-items: center; gap: 10px;
      padding: 20px 24px 0;
      mat-icon { color: #327ebd; font-size: 26px; width: 26px; height: 26px; }
      h2 { margin: 0; font-size: 1.15rem; font-weight: 600; color: #263238; }
    }
    [mat-dialog-title] { padding: 0 !important; }
    mat-dialog-content { padding: 16px 24px !important; min-width: 380px; }
    .dlg-form { display: flex; flex-direction: column; gap: 4px; padding-top: 8px; }
    .full-width { width: 100%; }
    .role-section { margin-top: 4px; }
    .role-label { font-size: .78rem; color: #78909c; display: block; margin-bottom: 8px; }
    .role-chips { display: flex; flex-wrap: wrap; gap: 8px; }
    .role-chip {
      padding: 4px 14px; border-radius: 20px; border: 1px solid #b0bec5;
      background: #f5f5f5; color: #546e7a; font-size: .82rem; cursor: pointer;
      transition: all .15s;
      &.selected { background: #327ebd; color: #fff; border-color: #327ebd; }
    }
    mat-dialog-actions { padding: 8px 24px 20px !important; gap: 8px; }
  `]
})
export class AddUserDialogComponent {
  private readonly fb = inject(FormBuilder);
  private readonly ref = inject(MatDialogRef<AddUserDialogComponent>);
  private readonly userService = inject(UserService);
  private readonly snackBar = inject(MatSnackBar);

  readonly saving = signal(false);
  readonly availableRoles = ['ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN', 'CLINICIAN'];

  readonly form = this.fb.nonNullable.group({
    username: ['', [Validators.required, Validators.maxLength(50)]],
    email:    ['', [Validators.required, Validators.email, Validators.maxLength(255)]],
    password: ['', [Validators.required, Validators.minLength(12), Validators.maxLength(72)]],
    roles:    [['RADIOLOGIST'] as string[]],
  });

  toggleRole(role: string): void {
    const current = this.form.value.roles ?? [];
    const updated = current.includes(role)
      ? current.filter((r) => r !== role)
      : [...current, role];
    this.form.patchValue({ roles: updated });
  }

  isRoleSelected(role: string): boolean {
    return (this.form.value.roles ?? []).includes(role);
  }

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true);
    const { username, email, password, roles } = this.form.getRawValue();
    this.userService.createUser({ username, email, password, roles }).subscribe({
      next: (user: UserSummary) => {
        this.snackBar.open(`User "${user.username}" created successfully`, 'OK', { panelClass: 'snack-success' });
        this.ref.close(user);
      },
      error: (err: { error?: { error?: string } }) => {
        this.snackBar.open(err.error?.error ?? 'Failed to create user', 'Dismiss', { panelClass: 'snack-error' });
        this.saving.set(false);
      },
    });
  }
}
