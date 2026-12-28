import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { AuthService } from '../../core/auth/auth.service';

@Component({
    selector: 'app-unauthorized',
    imports: [MatButtonModule, MatIconModule],
    template: `
    <div class="unauth-wrap">
      <div class="unauth-card">
        <mat-icon class="lock-icon">lock</mat-icon>
        <h1>Access Denied</h1>
        <p>Your account does not have permission to view this page.</p>
        <p class="role-hint">
          Your current role{{ roles.length > 1 ? 's' : '' }}:
          <strong>{{ roles.join(', ') || 'none' }}</strong>
        </p>
        <div class="actions">
          <button mat-flat-button color="primary" (click)="goBack()">
            <mat-icon>arrow_back</mat-icon> Go to Worklist
          </button>
        </div>
      </div>
    </div>
  `,
    changeDetection: ChangeDetectionStrategy.Eager,
    styles: [`
    .unauth-wrap {
      display: flex; align-items: center; justify-content: center;
      min-height: 100vh; background: #f5f7fa;
    }
    .unauth-card {
      background: #fff; border-radius: 12px; padding: 48px 56px;
      text-align: center; box-shadow: 0 4px 24px rgba(0,0,0,.10);
      max-width: 420px; width: 100%;
    }
    .lock-icon { font-size: 56px; width: 56px; height: 56px; color: #ef5350; margin-bottom: 16px; }
    h1 { margin: 0 0 12px; font-size: 1.6rem; color: #263238; font-weight: 700; }
    p { color: #546e7a; margin: 0 0 8px; }
    .role-hint { font-size: .9rem; }
    .actions { margin-top: 32px; }
  `]
})
export class UnauthorizedComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly roles = this.auth.currentUser()?.roles ?? [];
  goBack(): void { this.router.navigate(['/worklist']); }
}
