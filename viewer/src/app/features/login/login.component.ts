import { Component, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import {
  NbLayoutModule,
  NbInputModule,
  NbFormFieldModule,
  NbIconModule,
  NbButtonModule,
  NbSpinnerModule,
  NbToastrService,
} from '@nebular/theme';
import { AuthService } from '../../core/auth/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    NbLayoutModule,
    NbInputModule,
    NbFormFieldModule,
    NbIconModule,
    NbButtonModule,
    NbSpinnerModule,
  ],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly toastr = inject(NbToastrService);

  readonly form = this.fb.nonNullable.group({
    login: ['', [Validators.required, Validators.maxLength(255)]],
    password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(100)]],
  });

  readonly loading = signal(false);
  readonly errorMessage = signal<string | null>(null);

  readonly thumbSlices = [
    { id: 1, label: '14', active: false },
    { id: 2, label: '16', active: false },
    { id: 3, label: '18', active: true },
    { id: 4, label: '20', active: false },
    { id: 5, label: '22', active: false },
  ];

  onSubmit(): void {
    if (this.form.invalid || this.loading()) return;

    this.loading.set(true);
    this.errorMessage.set(null);

    this.authService.login(this.form.getRawValue()).subscribe({
      next: () => {
        this.loading.set(false);
        this.toastr.success('Welcome back to MRI Review Platform', 'Authenticated');
      },
      error: (err) => {
        this.loading.set(false);
        const status = err?.status;
        let msg = 'An unexpected error occurred. Please try again.';
        if (status === 401) {
          msg = 'Invalid username or password.';
        } else if (status === 0) {
          msg = 'Cannot reach server. Verify network connection.';
        }
        this.errorMessage.set(msg);
        this.toastr.danger(msg, 'Login Failed');
      },
    });
  }
}
