import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DialogRef } from '@angular/cdk/dialog';
import { DialogFrameComponent } from './dialog-frame.component';
import { PrefsService } from '../core/prefs.service';
import { MessageService } from './messages.service';

@Component({
  selector: 'pp-preferences-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame title="Preferences" (closed)="ref.close()">
      <div class="grid">
        <label for="idle">Sign out after inactivity (minutes)</label>
        <input id="idle" class="pp-input num" type="number" min="1" max="240" [ngModel]="p().idleMinutes" (ngModelChange)="idle($event)" />

        <label for="wheel">Mouse wheel scrolls</label>
        <select id="wheel" class="pp-select" [ngModel]="p().wheelForward ? 'fwd' : 'back'" (ngModelChange)="prefs.patch({ wheelForward: $event === 'fwd' })">
          <option value="fwd">Forward (wheel down = next image)</option>
          <option value="back">Backward (wheel down = previous image)</option>
        </select>

        <label>Real Size monitor pixel</label>
        <span class="v">{{ p().realSizePitchMm ? p().realSizePitchMm!.toFixed(4) + ' mm' : 'not set (View ▸ Real Size Display Setting…)' }}</span>
      </div>
      <ng-container footer>
        <button type="button" class="pp-btn danger" (click)="reset()">Reset all presets…</button>
        <button type="button" class="pp-btn primary" (click)="ref.close()">OK</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`.grid { display: grid; grid-template-columns: 250px 280px; gap: 10px 12px; align-items: center; } .num { width: 80px; } .v { color: var(--pp-text-dim); }`],
})
export class PreferencesDialogComponent {
  readonly ref = inject<DialogRef<void>>(DialogRef);
  readonly prefs = inject(PrefsService);
  private readonly messages = inject(MessageService);
  readonly p = computed(() => this.prefs.prefs());

  idle(v: number): void {
    const n = Math.round(Number(v));
    if (Number.isFinite(n) && n >= 1 && n <= 240) this.prefs.patch({ idleMinutes: n });
  }

  async reset(): Promise<void> {
    if (await this.messages.confirm('Reset every preset (W/L, LUT, sharpen, hanging, macros, toolbar) to the defaults?', 'Reset', 'Reset', true)) {
      this.prefs.resetAll();
    }
  }
}
