import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import type { TranslationKey } from '../core/i18n/en';
import { TitlebarComponent } from '../ui/titlebar.component';
import { IconComponent } from '../ui/icon.component';
import { AUTH_CARD_STYLES } from './auth-card.styles';

/** The server's rule; checked here only to tell the user early. */
export const MIN_PASSWORD_LENGTH = 12;

@Component({
  selector: 'pp-change-password',
  standalone: true,
  imports: [FormsModule, TitlebarComponent, IconComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-titlebar [title]="'pw.title' | t" />
    <div class="page">
      <form class="card" (ngSubmit)="submit()" autocomplete="off">
        <h1><pp-icon name="lock" /> {{ 'pw.heading' | t }}</h1>
        @if (required) { <div class="notice" role="status">{{ 'pw.required' | t }}</div> }
        <label>{{ 'pw.current' | t }}
          <input class="pp-input" name="current" type="password" [(ngModel)]="current" autocomplete="current-password" required autofocus />
        </label>
        <label>{{ 'pw.new' | t }}
          <input class="pp-input" name="next" type="password" [(ngModel)]="next" autocomplete="new-password" required maxlength="72" />
        </label>
        <label>{{ 'pw.confirm' | t }}
          <input class="pp-input" name="confirm" type="password" [(ngModel)]="confirm" autocomplete="new-password" required maxlength="72" />
        </label>
        <p class="hint">{{ 'pw.rule' | t: { min: minLength } }}</p>
        @if (error(); as key) { <div class="error" role="alert">{{ key | t: { min: minLength } }}</div> }
        @if (serverError()) { <div class="error" role="alert">{{ serverError() }}</div> }
        <button class="pp-btn primary" type="submit" [disabled]="busy() || !current || !next || !confirm">{{ (busy() ? 'pw.saving' : 'pw.save') | t }}</button>
        <button class="link" type="button" (click)="signOut()">{{ 'pw.signOut' | t }}</button>
      </form>
    </div>`,
  styles: [AUTH_CARD_STYLES],
})
export class ChangePasswordComponent {
  private readonly auth = inject(PpAuthService);
  readonly i18n = inject(I18nService);

  readonly minLength = MIN_PASSWORD_LENGTH;
  readonly required = this.auth.user()?.mustChangePassword === true;
  current = '';
  next = '';
  confirm = '';
  readonly busy = signal(false);
  readonly error = signal<TranslationKey | ''>('');
  /** The server's reason for refusing (wrong current password, publicly known password, …). */
  readonly serverError = signal('');

  submit(): void {
    if (this.busy()) return;
    this.serverError.set('');
    this.error.set(this.next.length < MIN_PASSWORD_LENGTH ? 'pw.tooShort' : this.next !== this.confirm ? 'pw.mismatch' : '');
    if (this.error()) return;
    this.busy.set(true);
    this.auth.changePassword(this.current, this.next).subscribe({
      next: () => this.clear(),
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.current = '';
        const reason = (e.error as { error?: unknown } | null)?.error;
        if ((e.status === 400 || e.status === 429) && typeof reason === 'string') this.serverError.set(reason);
        else this.error.set('pw.failed');
      },
    });
  }

  signOut(): void {
    this.clear();
    this.auth.logout();
  }

  private clear(): void {
    this.current = this.next = this.confirm = '';
  }
}
