import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import { apiError } from '../core/api-error';
import { BackupApi, BackupConfig, BackupKind, BackupPlan, BackupView, FREQUENCIES, Frequency } from './backup.api';
import { dateTime, isValid, lossWarning, weekdayName } from './backup-text';

/** The dialog closes with the saved view, or nothing when cancelled. */
export type BackupSettingsResult = BackupView | undefined;

/** "Automatic backup settings" (the gear on the Backup tab). Nothing changes until Save succeeds. */
@Component({
    selector: 'pp-backup-settings-dialog',
    imports: [FormsModule, DialogFrameComponent, TPipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
    <pp-dialog-frame [title]="'bk.dlgTitle' | t" (closed)="ref.close(undefined)">
      <div class="plans">
        @for (kind of kinds; track kind) {
          <fieldset [attr.data-plan]="kind">
            <legend>{{ (kind === 'records' ? 'bk.records' : 'bk.images') | t }}</legend>
            <p class="note">{{ (kind === 'records' ? 'bk.recordsHint' : 'bk.imagesHint') | t }}</p>
            <label class="chk">
              <input type="checkbox" [ngModel]="draft()[kind].enabled" (ngModelChange)="set(kind, { enabled: $event })" />
              {{ 'bk.auto' | t }}
            </label>
            <label class="row">
              <span>{{ 'bk.how' | t }}</span>
              <select class="pp-select" data-field="frequency" [disabled]="!draft()[kind].enabled"
                      [ngModel]="draft()[kind].frequency" (ngModelChange)="set(kind, { frequency: $event })">
                @for (f of frequencies; track f) { <option [ngValue]="f">{{ frequencyKey(f) | t }}</option> }
              </select>
            </label>
            @if (draft()[kind].frequency === 'WEEKLY') {
              <label class="row">
                <span>{{ 'bk.weekday' | t }}</span>
                <select class="pp-select" data-field="weekday" [disabled]="!draft()[kind].enabled"
                        [ngModel]="draft()[kind].weekday" (ngModelChange)="set(kind, { weekday: $event })">
                  @for (d of days(); track d.n) { <option [ngValue]="d.n">{{ d.name }}</option> }
                </select>
              </label>
            }
            @if (draft()[kind].frequency === 'MONTHLY') {
              <label class="row">
                <span>{{ 'bk.monthDay' | t }}</span>
                <input class="pp-input" type="number" min="1" max="28" data-field="monthDay" [disabled]="!draft()[kind].enabled"
                       [ngModel]="draft()[kind].monthDay" (ngModelChange)="set(kind, { monthDay: $event })" />
              </label>
            }
            <label class="row">
              <span>{{ 'bk.time' | t }}</span>
              <input class="pp-input" type="time" data-field="time" [disabled]="!draft()[kind].enabled"
                     [ngModel]="draft()[kind].time" (ngModelChange)="set(kind, { time: $event })" />
            </label>
          </fieldset>
        }
      </div>

      @if (loss(); as warning) {
        <div class="warn" role="status">
          <span>{{ warning }}</span>
          <button type="button" class="pp-btn" data-action="daily" (click)="set('records', { frequency: 'DAILY' })">{{ 'bk.useDaily' | t }}</button>
        </div>
      }

      <fieldset>
        <legend>{{ 'bk.keep' | t }}</legend>
        <label class="row">
          <span>{{ 'bk.keepDays' | t }}</span>
          <input class="pp-input" type="number" min="30" max="3650" data-field="keepDays"
                 [ngModel]="draft().keepDays" (ngModelChange)="patch({ keepDays: $event })" />
        </label>
        <label class="row">
          <span>{{ 'bk.keepCount' | t }}</span>
          <input class="pp-input" type="number" min="3" max="500" data-field="keepCount"
                 [ngModel]="draft().keepCount" (ngModelChange)="patch({ keepCount: $event })" />
        </label>
        <p class="note">{{ 'bk.keepNote' | t }}</p>
      </fieldset>

      <fieldset>
        <legend>{{ 'bk.serverSet' | t }}</legend>
        <p class="fact">{{ (data.status.encrypted ? 'bk.encrypted' : 'bk.notEncrypted') | t }}</p>
        <p class="fact">{{ offsite() }}</p>
        <p class="note">{{ 'bk.serverNote' | t }}</p>
      </fieldset>

      @if (!valid()) { <p class="error" role="alert">{{ 'bk.invalid' | t }}</p> }
      @if (error(); as message) { <p class="error" role="alert">{{ message }}</p> }

      <div footer class="foot">
        <button type="button" class="pp-btn" (click)="ref.close(undefined)">{{ 'common.cancel' | t }}</button>
        <button type="button" class="pp-btn" data-action="save" [disabled]="!canSave()" (click)="save()">{{ 'common.save' | t }}</button>
      </div>
    </pp-dialog-frame>`,
    styles: [`
    :host { display: block; width: 620px; max-width: 100vw; }
    .plans { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    fieldset { border: 1px solid #55565b; margin: 0 0 10px; padding: 6px 10px 8px; min-width: 0; }
    legend { padding: 0 6px; color: var(--pp-text-dim); font-size: 11px; }
    .row { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
    .row span { flex: 1; } .row select, .row input { width: 120px; flex: none; }
    .chk { display: flex; align-items: center; gap: 6px; margin-top: 4px; }
    .note { color: var(--pp-text-dim); font-size: 11px; margin: 4px 0 0; }
    .fact { margin: 2px 0; }
    .warn { display: flex; align-items: center; gap: 10px; border: 1px solid var(--pp-warn); color: var(--pp-warn); padding: 6px 8px; margin: 0 0 10px; }
    .warn span { flex: 1; } .warn button { flex: none; }
    .error { color: var(--pp-danger); margin: 4px 0 0; }
    .foot { display: flex; gap: 8px; }
  `]
})
export class BackupSettingsDialogComponent {
  readonly ref = inject<DialogRef<BackupSettingsResult>>(DialogRef);
  readonly data = inject<BackupView>(DIALOG_DATA);
  private readonly api = inject(BackupApi);
  private readonly i18n = inject(I18nService);

  readonly kinds: readonly BackupKind[] = ['records', 'images'];
  readonly frequencies = FREQUENCIES;
  readonly draft = signal<BackupConfig>(structuredClone(this.data.config));
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  readonly valid = computed(() => isValid(this.draft()));
  /** The default can be saved as it is, which records who chose it. */
  readonly canSave = computed(() => this.valid() && !this.saving()
    && (!this.data.customised || JSON.stringify(this.draft()) !== JSON.stringify(this.data.config)));
  readonly loss = computed(() => lossWarning(this.draft(), this.i18n.t));
  readonly days = computed(() => [1, 2, 3, 4, 5, 6, 7].map((n) => ({ n, name: weekdayName(n, this.i18n.lang()) })));
  readonly offsite = computed(() => this.data.status.offsiteFetchedAt
    ? this.i18n.t('bk.offsite', { when: dateTime(this.data.status.offsiteFetchedAt, this.i18n.t, this.i18n.lang()) })
    : this.i18n.t('bk.noOffsite'));

  frequencyKey(f: Frequency): 'bk.freqDaily' | 'bk.freqWeekly' | 'bk.freqMonthly' {
    return f === 'DAILY' ? 'bk.freqDaily' : f === 'WEEKLY' ? 'bk.freqWeekly' : 'bk.freqMonthly';
  }

  set(kind: BackupKind, change: Partial<BackupPlan>): void {
    this.draft.update((d) => ({ ...d, [kind]: { ...d[kind], ...change } }));
    this.error.set(null);
  }

  patch(change: Partial<BackupConfig>): void {
    this.draft.update((d) => ({ ...d, ...change }));
    this.error.set(null);
  }

  save(): void {
    if (!this.canSave()) return;
    this.saving.set(true);
    this.api.save(this.draft()).subscribe({
      next: (view) => this.ref.close(view),
      error: (e) => {
        this.saving.set(false);
        this.error.set(apiError(e, this.i18n, 'bk.saveFailed'));
      },
    });
  }
}
