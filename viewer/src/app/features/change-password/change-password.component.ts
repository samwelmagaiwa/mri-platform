import { Component, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators, AbstractControl, ValidationErrors } from '@angular/forms';
import {
  NbLayoutModule,
  NbCardModule,
  NbInputModule,
  NbFormFieldModule,
  NbIconModule,
  NbButtonModule,
  NbSpinnerModule,
  NbToastrService,
} from '@nebular/theme';
import { AuthService } from '../../core/auth/auth.service';

function passwordMatchValidator(group: AbstractControl): ValidationErrors | null {
  const np = group.get('newPassword')?.value;
  const cp = group.get('confirmPassword')?.value;
  return np && cp && np !== cp ? { passwordMismatch: true } : null;
}

@Component({
  selector: 'app-change-password',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    NbLayoutModule,
    NbCardModule,
    NbInputModule,
    NbFormFieldModule,
    NbIconModule,
    NbButtonModule,
    NbSpinnerModule,
  ],
  templateUrl: './change-password.component.html',
  styleUrl: './change-password.component.scss',
})
export class ChangePasswordComponent {
  private readonly fb = inject(FormBuilder);
  readonly authService = inject(AuthService);
  private readonly toastr = inject(NbToastrService);

  readonly form = this.fb.group(
    {
      currentPassword: ['', [Validators.required]],
      newPassword: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(100)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: passwordMatchValidator }
  );

  readonly loading = signal(false);
  readonly errorMessage = signal('');

  onSubmit(): void {
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    const { currentPassword, newPassword } = this.form.value;

    this.loading.set(true);
    this.errorMessage.set('');

    this.authService
      .changePassword({ currentPassword: currentPassword!, newPassword: newPassword! })
      .subscribe({
        next: () => {
          this.loading.set(false);
          this.toastr.success('Your password has been updated successfully', 'Password Changed');
        },
        error: (err) => {
          this.loading.set(false);
          const msg = err?.error?.message || 'Failed to change password. Please verify current password.';
          this.errorMessage.set(msg);
          this.toastr.danger(msg, 'Update Failed');
        },
      });
  }
}
