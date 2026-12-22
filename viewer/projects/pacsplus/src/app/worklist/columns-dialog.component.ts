import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList } from '@angular/cdk/drag-drop';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DialogFrameComponent } from '../ui/dialog-frame.component';
import { I18nService } from '../core/i18n/i18n.service';
import { TPipe } from '../core/i18n/t.pipe';
import type { TranslationKey } from '../core/i18n/en';

export interface ColumnsDialogData {
  /** Every column the table can show, in its default order. */
  all: ReadonlyArray<{ id: string; label: TranslationKey }>;
  /** The ids shown now, in order. */
  visible: readonly string[];
}

/** What the dialog hands back: the columns to show, in order, or a request for the defaults. */
export type ColumnsDialogResult = { columns: string[] } | { reset: true };

/**
 * Chooses which columns a table shows and in what order. Shown columns come first (move them with the arrows or by
 * dragging); the others are listed below, unticked. At least one column always stays shown.
 */
@Component({
  selector: 'pp-columns-dialog',
  standalone: true,
  imports: [DialogFrameComponent, TPipe, CdkDropList, CdkDrag, CdkDragHandle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <pp-dialog-frame [title]="'wl.columnsTitle' | t" (closed)="cancel()">
      <p class="hint">{{ 'wl.columnsHint' | t }}</p>
      <div class="list" cdkDropList [cdkDropListData]="shown()" (cdkDropListDropped)="drop($event)" role="list">
        @for (c of shown(); track c.id; let i = $index; let first = $first; let last = $last) {
          <div class="row" cdkDrag cdkDragLockAxis="y" role="listitem">
            <span class="grab" cdkDragHandle aria-hidden="true">⋮⋮</span>
            <label class="pick">
              <input type="checkbox" checked [disabled]="shown().length === 1" (change)="toggle(c.id)" />
              <span>{{ c.label | t }}</span>
            </label>
            <button type="button" class="mv" [disabled]="first" (click)="move(i, -1)" [attr.aria-label]="'wl.colUp' | t: { name: name(c.label) }" [title]="'wl.colUp' | t: { name: name(c.label) }">▲</button>
            <button type="button" class="mv" [disabled]="last" (click)="move(i, 1)" [attr.aria-label]="'wl.colDown' | t: { name: name(c.label) }" [title]="'wl.colDown' | t: { name: name(c.label) }">▼</button>
          </div>
        }
      </div>
      @if (hidden().length) {
        <div class="list off" role="list">
          @for (c of hidden(); track c.id) {
            <div class="row" role="listitem">
              <span class="grab dim" aria-hidden="true"></span>
              <label class="pick">
                <input type="checkbox" (change)="toggle(c.id)" />
                <span>{{ c.label | t }}</span>
              </label>
            </div>
          }
        </div>
      }
      <ng-container footer>
        <button type="button" class="pp-btn" (click)="reset()">{{ 'wl.resetColumns' | t }}</button>
        <button type="button" class="pp-btn" (click)="cancel()">{{ 'common.cancel' | t }}</button>
        <button type="button" class="pp-btn primary" (click)="apply()">{{ 'common.ok' | t }}</button>
      </ng-container>
    </pp-dialog-frame>`,
  styles: [`
    :host { display: block; }
    .hint { margin: 0 0 8px; color: var(--pp-text-dim); max-width: 340px; font-size: 12px; }
    .list { display: flex; flex-direction: column; min-width: 320px; border: 1px solid #1c1d20; background: #2f3033; }
    .list.off { margin-top: 8px; opacity: .85; }
    .row { display: flex; align-items: center; gap: 6px; height: 26px; padding: 0 6px; background: #46474c; border-bottom: 1px solid #1c1d20; }
    .row:nth-child(even) { background: #404146; }
    .grab { width: 14px; color: #8d9096; cursor: grab; user-select: none; text-align: center; }
    .grab.dim { cursor: default; }
    .pick { flex: 1; display: flex; align-items: center; gap: 8px; cursor: pointer; }
    .mv { width: 22px; height: 20px; padding: 0; border: 1px solid #1c1d20; background: #55565b; color: #e5e6e8; font-size: 9px; cursor: pointer; }
    .mv:hover:not(:disabled) { background: #6a6b71; }
    .mv:disabled { opacity: .35; cursor: default; }
    .mv:focus-visible, .pick input:focus-visible { outline: 1px solid #3d8fd8; outline-offset: 1px; }
    .cdk-drag-preview { box-shadow: 0 4px 14px rgba(0,0,0,.6); background: #55565b; }
    .cdk-drag-placeholder { opacity: .35; }
    .cdk-drop-list-dragging .row:not(.cdk-drag-placeholder) { transition: transform 120ms ease; }
  `],
})
export class ColumnsDialogComponent {
  readonly data = inject<ColumnsDialogData>(DIALOG_DATA);
  readonly ref = inject<DialogRef<ColumnsDialogResult | null>>(DialogRef);
  private readonly i18n = inject(I18nService);

  private readonly byId = new Map(this.data.all.map((c) => [c.id, c]));
  /** Ids shown, in order; the rest are hidden. */
  private readonly order = signal<string[]>(this.data.visible.filter((id) => this.byId.has(id)));

  readonly shown = computed(() => this.order().map((id) => this.byId.get(id)!));
  readonly hidden = computed(() => this.data.all.filter((c) => !this.order().includes(c.id)));

  name(label: TranslationKey): string { return this.i18n.t(label); }

  toggle(id: string): void {
    const cur = this.order();
    if (cur.includes(id)) {
      if (cur.length > 1) this.order.set(cur.filter((x) => x !== id)); // the last shown column cannot be hidden
    } else if (this.byId.has(id)) {
      this.order.set([...cur, id]);
    }
  }

  move(index: number, by: -1 | 1): void {
    const cur = [...this.order()];
    const to = index + by;
    if (index < 0 || index >= cur.length || to < 0 || to >= cur.length) return;
    [cur[index], cur[to]] = [cur[to], cur[index]];
    this.order.set(cur);
  }

  drop(ev: Pick<CdkDragDrop<unknown>, 'previousIndex' | 'currentIndex'>): void {
    const cur = [...this.order()];
    const { previousIndex: from, currentIndex: to } = ev;
    if (from === to || from < 0 || from >= cur.length || to < 0 || to >= cur.length) return;
    cur.splice(to, 0, ...cur.splice(from, 1));
    this.order.set(cur);
  }

  apply(): void { this.ref.close({ columns: this.order() }); }
  reset(): void { this.ref.close({ reset: true }); }
  cancel(): void { this.ref.close(null); }
}
