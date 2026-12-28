import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Dialog, DialogRef } from '@angular/cdk/dialog';
import { DialogFrameComponent } from './dialog-frame.component';
import { PrefsService } from '../core/prefs.service';
import { MessageService } from './messages.service';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { DicomServersDialogComponent } from '../dicom-servers/dicom-servers-dialog.component';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import { LANGS, Lang, isLang } from '../core/i18n/translate';
import { IDLE_MINUTES } from '../core/prefs-limits';

@Component({
  selector: 'pp-preferences-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'prefs.title' | t" (closed)="ref.close()">
      <div class="grid">
        <label for="lang">{{ 'prefs.language' | t }}</label>
        <select id="lang" class="pp-select" [ngModel]="i18n.lang()" (ngModelChange)="setLanguage($event)">
          @for (l of langs; track l.id) { <option [value]="l.id">{{ l.label }}</option> }
        </select>

        <label for="idle">{{ 'prefs.idle' | t }}</label>
        <input #idleBox id="idle" class="pp-input num" type="number" inputmode="numeric" step="1" [min]="idleLimits.min" [max]="idleLimits.max"
               [ngModel]="p().idleMinutes" (ngModelChange)="idle($event)" (blur)="idleBox.value = '' + p().idleMinutes" />

        <label for="wheel">{{ 'prefs.wheel' | t }}</label>
        <select id="wheel" class="pp-select" [ngModel]="p().wheelForward ? 'fwd' : 'back'" (ngModelChange)="prefs.patch({ wheelForward: $event === 'fwd' })">
          <option value="fwd">{{ 'prefs.wheelFwd' | t }}</option>
          <option value="back">{{ 'prefs.wheelBack' | t }}</option>
        </select>

        <label for="prefetch">{{ 'prefs.prefetch' | t }}</label>
        <input id="prefetch" type="checkbox" class="chk" [ngModel]="p().prefetch" (ngModelChange)="prefs.patch({ prefetch: $event === true })" [title]="'prefs.prefetchHint' | t" />

        <label>{{ 'prefs.pitch' | t }}</label>
        <span class="v">{{ p().realSizePitchMm ? p().realSizePitchMm!.toFixed(4) + ' mm' : ('prefs.pitchNone' | t) }}</span>
      </div>
      <ng-container footer>
        @if (isAdmin) { <button type="button" class="pp-btn" (click)="servers()">{{ 'ds.open' | t }}</button> }
        <button type="button" class="pp-btn danger" (click)="reset()">{{ 'prefs.resetBtn' | t }}</button>
        <button type="button" class="pp-btn primary" (click)="ref.close()">{{ 'common.ok' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.grid { display: grid; grid-template-columns: 250px 280px; gap: 10px 12px; align-items: center; } .num { width: 80px; } .v { color: var(--pp-text-dim); } .chk { justify-self: start; }`],
})
export class PreferencesDialogComponent {
  readonly ref = inject<DialogRef<void>>(DialogRef);
  readonly prefs = inject(PrefsService);
  readonly i18n = inject(I18nService);
  readonly langs = LANGS;
  readonly idleLimits = IDLE_MINUTES;
  private readonly messages = inject(MessageService);
  private readonly dialog = inject(Dialog);
  /** Only shown to administrators; the server enforces the role on every call. */
  readonly isAdmin = inject(PpAuthService).hasRole('ADMIN');
  readonly p = computed(() => this.prefs.prefs());

  servers(): void {
    this.dialog.open(DicomServersDialogComponent, { hasBackdrop: true, backdropClass: 'cdk-overlay-dark-backdrop' });
  }

  /** Applies at once in every window; stored per user, so the next sign-in on this computer opens in it. */
  setLanguage(v: unknown): void {
    if (isLang(v)) { this.i18n.setLang(v as Lang); this.prefs.patch({ language: v }); }
  }

  /** Only a whole number within the bounds is taken while typing; on leaving the box it shows what is really in force. */
  idle(v: unknown): void {
    const n = typeof v === 'number' ? v : Number.NaN;
    if (Number.isInteger(n) && n >= IDLE_MINUTES.min && n <= IDLE_MINUTES.max) this.prefs.patch({ idleMinutes: n });
  }

  async reset(): Promise<void> {
    if (await this.messages.confirm(this.i18n.t('prefs.resetQ'), this.i18n.t('common.reset'), this.i18n.t('common.reset'), true)) {
      this.prefs.resetAll();
    }
  }
}
