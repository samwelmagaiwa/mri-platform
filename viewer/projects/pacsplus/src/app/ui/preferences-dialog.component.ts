import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DialogRef } from '@angular/cdk/dialog';
import { DialogFrameComponent } from './dialog-frame.component';
import { PrefsService } from '../core/prefs.service';
import { MessageService } from './messages.service';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import { LANGS, Lang, isLang } from '../core/i18n/translate';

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
        <input id="idle" class="pp-input num" type="number" min="1" max="240" [ngModel]="p().idleMinutes" (ngModelChange)="idle($event)" />

        <label for="wheel">{{ 'prefs.wheel' | t }}</label>
        <select id="wheel" class="pp-select" [ngModel]="p().wheelForward ? 'fwd' : 'back'" (ngModelChange)="prefs.patch({ wheelForward: $event === 'fwd' })">
          <option value="fwd">{{ 'prefs.wheelFwd' | t }}</option>
          <option value="back">{{ 'prefs.wheelBack' | t }}</option>
        </select>

        <label>{{ 'prefs.pitch' | t }}</label>
        <span class="v">{{ p().realSizePitchMm ? p().realSizePitchMm!.toFixed(4) + ' mm' : ('prefs.pitchNone' | t) }}</span>
      </div>
      <ng-container footer>
        <button type="button" class="pp-btn danger" (click)="reset()">{{ 'prefs.resetBtn' | t }}</button>
        <button type="button" class="pp-btn primary" (click)="ref.close()">{{ 'common.ok' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.grid { display: grid; grid-template-columns: 250px 280px; gap: 10px 12px; align-items: center; } .num { width: 80px; } .v { color: var(--pp-text-dim); }`],
})
export class PreferencesDialogComponent {
  readonly ref = inject<DialogRef<void>>(DialogRef);
  readonly prefs = inject(PrefsService);
  readonly i18n = inject(I18nService);
  readonly langs = LANGS;
  private readonly messages = inject(MessageService);
  readonly p = computed(() => this.prefs.prefs());

  /** Applies at once in every window; stored per user, so the next sign-in on this computer opens in it. */
  setLanguage(v: unknown): void {
    if (isLang(v)) { this.i18n.setLang(v as Lang); this.prefs.patch({ language: v }); }
  }

  idle(v: number): void {
    const n = Math.round(Number(v));
    if (Number.isFinite(n) && n >= 1 && n <= 240) this.prefs.patch({ idleMinutes: n });
  }

  async reset(): Promise<void> {
    if (await this.messages.confirm(this.i18n.t('prefs.resetQ'), this.i18n.t('common.reset'), this.i18n.t('common.reset'), true)) {
      this.prefs.resetAll();
    }
  }
}
