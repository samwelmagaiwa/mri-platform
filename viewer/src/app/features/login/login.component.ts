import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="login-page">
      <h1>MRI Platform</h1>
      <p>Muhimbili National Hospital</p>
      <p class="note">Login form — Phase 1 (T1-07)</p>
    </div>
  `,
  styles: [`
    .login-page {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100vh;
      gap: 1rem;
    }
    .note { color: #888; font-size: 12px; }
  `],
})
export class LoginComponent {}
