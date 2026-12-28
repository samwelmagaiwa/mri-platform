import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { TPipe } from '../core/i18n/t.pipe';
import type { TranslationKey } from '../core/i18n/en';
import {
  CLICK_ACTIONS, CONFIG_BUTTONS, CONFIG_FILTERS, ClickAction, ConfigButton, ConfigFilter, DEFAULT_WORKLIST_CONFIG, ENTER_ACTIONS, EnterAction,
  WorklistConfig, sameConfig, sanitizeWorklistConfig,
} from './worklist-config';

export interface WorklistConfigDialogData {
  config: WorklistConfig;
  /** The import button only exists for those who may import, so it is not offered to the rest. */
  canImport: boolean;
  /** Likewise for retrieving from another server. */
  canRetrieve: boolean;
  /** Opens the dialog that chooses the columns of a list. */
  chooseColumns: (list: 'exams' | 'orders') => void;
}

/** The dialog closes with the new configuration, or nothing when cancelled. */
export type WorklistConfigResult = WorklistConfig | undefined;

const BUTTON_LABEL: Record<ConfigButton, TranslationKey> = {
  open: 'cm.open', compare: 'cm.openCompare', report: 'cm.report', print: 'cm.reportPrint', scp: 'cm.sendScp', folder: 'cm.sendFolder',
  import: 'cm.import', retrieve: 'ret.title', modify: 'cm.modify', merge: 'cm.mergeExam', split: 'cm.splitExam', refer: 'cm.refer', help: 'cm.help',
};
const FILTER_LABEL: Record<ConfigFilter, TranslationKey> = {
  patientId: 'wl.colPatientId', patientName: 'wl.colPatientName', modality: 'wl.colModality', studyDesc: 'wl.colStudyDesc',
  report: 'wl.colReport', priority: 'wl.colPriority', accession: 'wl.colAccession', dept: 'wl.colDept',
};
const ENTER_LABEL: Record<EnterAction, TranslationKey> = { open: 'wc.actOpen', 'new-old': 'wc.actNewOld', search: 'wc.actSearch', none: 'wc.actNone' };
const CLICK_LABEL: Record<ClickAction, TranslationKey> = { open: 'wc.actOpen', 'new-old': 'wc.actNewOld', none: 'wc.actNone' };

/** "Worklist Configuration" (the wrench icon of the worklist toolbar). Nothing changes until OK. */
@Component({
  selector: 'pp-worklist-config-dialog',
  standalone: true,
  imports: [FormsModule, DialogFrameComponent, TPipe],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    <pp-dialog-frame [title]="'wc.title' | t" (closed)="ref.close(undefined)">
      <div class="cols3">
        <fieldset>
          <legend>{{ 'wc.columns' | t }}</legend>
          <div class="colrow">
            <select class="pp-select" [(ngModel)]="list" [attr.aria-label]="'wc.columns' | t">
              <option value="exams">{{ 'wc.listExams' | t }}</option>
              <option value="orders">{{ 'wc.listOrders' | t }}</option>
            </select>
            <button type="button" class="pp-btn" (click)="data.chooseColumns(list)">{{ 'wc.chooseColumns' | t }}</button>
          </div>
          <p class="note">{{ 'wc.columnsNote' | t }}</p>
        </fieldset>

        <fieldset>
          <legend>{{ 'wc.buttons' | t }}</legend>
          <div class="checks">
            @for (b of buttons(); track b) {
              <label class="chk"><input type="checkbox" [checked]="!hidden().buttons.has(b)" (change)="toggleButton(b)" /> {{ labelOfButton(b) | t }}</label>
            }
          </div>
        </fieldset>

        <fieldset>
          <legend>{{ 'wc.filters' | t }}</legend>
          <div class="checks">
            @for (f of filters; track f) {
              <label class="chk"><input type="checkbox" [checked]="!hidden().filters.has(f)" (change)="toggleFilter(f)" /> {{ labelOfFilter(f) | t }}</label>
            }
          </div>
        </fieldset>
      </div>

      <fieldset class="opts">
        <legend>{{ 'wc.options' | t }}</legend>
        <label class="chk"><input type="checkbox" [ngModel]="cfg().showDateFilter" (ngModelChange)="set('showDateFilter', $event)" /> {{ 'wc.showDate' | t }}</label>
        <div class="note ind">{{ 'wc.showDateNote' | t }}</div>
        <label class="chk"><input type="checkbox" [ngModel]="cfg().patientIdSearchesAllDates" (ngModelChange)="set('patientIdSearchesAllDates', $event)" /> {{ 'wc.pidAllDates' | t }}</label>
        <label class="chk"><input type="checkbox" [ngModel]="cfg().unreadGoesToReport" (ngModelChange)="set('unreadGoesToReport', $event)" /> {{ 'wc.unreadReport' | t }}</label>
        <div class="pick">
          <label for="wc-enter">{{ 'wc.enterKey' | t }}</label>
          <select id="wc-enter" class="pp-select" [ngModel]="cfg().enterKey" (ngModelChange)="set('enterKey', $event)">
            @for (a of enterActions; track a) { <option [value]="a">{{ labelOfEnter(a) | t }}</option> }
          </select>
        </div>
        <div class="pick">
          <label for="wc-dbl">{{ 'wc.doubleClick' | t }}</label>
          <select id="wc-dbl" class="pp-select" [ngModel]="cfg().doubleClick" (ngModelChange)="set('doubleClick', $event)">
            @for (a of clickActions; track a) { <option [value]="a">{{ labelOfClick(a) | t }}</option> }
          </select>
        </div>
      </fieldset>

      <ng-container footer>
        <button type="button" class="pp-btn" [disabled]="isDefault()" (click)="loadDefault()">{{ 'wc.loadDefault' | t }}</button>
        <span class="spacer"></span>
        <button type="button" class="pp-btn" (click)="ref.close(undefined)">{{ 'common.cancel' | t }}</button>
        <button type="button" class="pp-btn primary" (click)="ref.close(cfg())">{{ 'common.ok' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`
    :host { display: block; }
    .cols3 { display: grid; grid-template-columns: 250px 220px 220px; gap: 10px; }
    fieldset { border: 1px solid #55565b; margin: 0 0 10px; padding: 6px 10px 8px; min-width: 0; }
    legend { padding: 0 6px; color: var(--pp-text-dim); font-size: 11px; }
    .checks { display: flex; flex-direction: column; gap: 3px; max-height: 232px; overflow: auto; }
    .chk { display: flex; align-items: center; gap: 6px; }
    .colrow { display: flex; gap: 6px; align-items: center; }
    .colrow select { flex: 1; }
    .note { color: var(--pp-text-dim); font-size: 11px; margin: 6px 0 0; } .ind { margin: 0 0 4px 22px; }
    .opts .pick { display: flex; align-items: center; gap: 10px; margin-top: 8px; }
    .opts .pick label { width: 190px; flex: none; } .opts .pick select { flex: 1; max-width: 240px; }
    .spacer { flex: 1; }
  `],
})
export class WorklistConfigDialogComponent {
  readonly ref = inject<DialogRef<WorklistConfigResult>>(DialogRef);
  readonly data = inject<WorklistConfigDialogData>(DIALOG_DATA);

  readonly cfg = signal<WorklistConfig>(sanitizeWorklistConfig(this.data.config));
  readonly buttons = computed(() => CONFIG_BUTTONS.filter((b) => (b !== 'import' || this.data.canImport) && (b !== 'retrieve' || this.data.canRetrieve)));
  readonly filters = CONFIG_FILTERS;
  readonly enterActions = ENTER_ACTIONS;
  readonly clickActions = CLICK_ACTIONS;
  list: 'exams' | 'orders' = 'exams';

  readonly hidden = computed(() => ({ buttons: new Set<string>(this.cfg().hiddenButtons), filters: new Set<string>(this.cfg().hiddenFilters) }));
  readonly isDefault = computed(() => sameConfig(this.cfg(), DEFAULT_WORKLIST_CONFIG as WorklistConfig));

  readonly labelOfButton = (b: ConfigButton): TranslationKey => BUTTON_LABEL[b];
  readonly labelOfFilter = (f: ConfigFilter): TranslationKey => FILTER_LABEL[f];
  readonly labelOfEnter = (a: EnterAction): TranslationKey => ENTER_LABEL[a];
  readonly labelOfClick = (a: ClickAction): TranslationKey => CLICK_LABEL[a];

  toggleButton(b: ConfigButton): void {
    this.cfg.update((c) => ({ ...c, hiddenButtons: c.hiddenButtons.includes(b) ? c.hiddenButtons.filter((x) => x !== b) : [...c.hiddenButtons, b] }));
  }

  toggleFilter(f: ConfigFilter): void {
    this.cfg.update((c) => ({ ...c, hiddenFilters: c.hiddenFilters.includes(f) ? c.hiddenFilters.filter((x) => x !== f) : [...c.hiddenFilters, f] }));
  }

  set<K extends keyof WorklistConfig>(key: K, value: WorklistConfig[K]): void {
    this.cfg.update((c) => sanitizeWorklistConfig({ ...c, [key]: value }));
  }

  /** Back to the standard worklist. */
  loadDefault(): void {
    this.cfg.set(sanitizeWorklistConfig(DEFAULT_WORKLIST_CONFIG));
  }
}
