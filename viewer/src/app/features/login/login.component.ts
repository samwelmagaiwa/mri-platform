import { Component, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, Validators } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar } from '@angular/material/snack-bar';
import { ActivatedRoute } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';

@Component({
    selector: 'app-login',
    imports: [
        CommonModule,
        ReactiveFormsModule,
        MatFormFieldModule,
        MatInputModule,
        MatButtonModule,
        MatIconModule,
        MatProgressSpinnerModule,
    ],
    templateUrl: './login.component.html',
    styleUrl: './login.component.scss'
})
export class LoginComponent {
  private readonly fb = inject(FormBuilder);
  private readonly authService = inject(AuthService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly route = inject(ActivatedRoute);

  readonly form = this.fb.nonNullable.group({
    login:    ['', [Validators.required, Validators.maxLength(255)]],
    password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(100)]],
  });

  readonly loading = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly showPassword = signal(false);

  readonly thumbSlices = [
    { id: 1, label: '14', active: false },
    { id: 2, label: '16', active: false },
    { id: 3, label: '18', active: true },
    { id: 4, label: '20', active: false },
    { id: 5, label: '22', active: false },
  ];

  toggleShowPassword(): void {
    this.showPassword.update(v => !v);
  }

  onSubmit(): void {
    if (this.form.invalid || this.loading()) return;
    this.loading.set(true);
    this.errorMessage.set(null);

    this.authService.login(this.form.getRawValue(), this.route.snapshot.queryParamMap.get('returnUrl')).subscribe({
      next: () => {
        this.loading.set(false);
        this.snackBar.open('Welcome back to MRI Review Platform', 'OK', { panelClass: 'snack-success' });
      },
      error: (err) => {
        this.loading.set(false);
        const status = err?.status;
        let msg = 'An unexpected error occurred. Please try again.';
        if (status === 401) msg = 'Invalid username or password.';
        else if (status === 0) msg = 'Cannot reach server. Verify network connection.';
        this.errorMessage.set(msg);
        this.snackBar.open(msg, 'Dismiss', { panelClass: 'snack-error' });
      },
    });
  }
}
