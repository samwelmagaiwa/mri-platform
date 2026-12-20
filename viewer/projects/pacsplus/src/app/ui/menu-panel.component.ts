import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { IconComponent } from './icon.component';
import { MenuItem } from './menu.model';

/** One column of menu entries; entries with children open a flyout on hover. */
@Component({
  selector: 'pp-menu-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel" role="menu" (contextmenu)="$event.preventDefault()">
      @for (item of items(); track $index) {
        @if (item.separator) {
          <div class="sep" role="separator"></div>
        } @else {
          <div class="item" role="menuitem" [class.disabled]="item.disabled" [class.open]="open() === $index"
               [title]="item.hint ?? ''" [attr.aria-disabled]="item.disabled ? true : null"
               (mouseenter)="open.set(item.children && !item.disabled ? $index : null)"
               (click)="activate(item, $index)">
            <span class="check">@if (item.checked) { <pp-icon name="check" /> }</span>
            @if (item.icon) { <pp-icon class="ico" [name]="item.icon" /> }
            <span class="label">{{ item.label }}</span>
            <span class="shortcut">{{ item.shortcut }}</span>
            <span class="arrow">@if (item.children) { <pp-icon name="chevron-right" /> }</span>
            @if (item.children && open() === $index) {
              <div class="flyout">
                <pp-menu-panel [items]="item.children" (picked)="picked.emit($event)" />
              </div>
            }
          </div>
        }
      }
    </div>`,
  styles: [`
    :host { display: block; }
    .panel { background: var(--pp-bg-menu); border: 1px solid #000; box-shadow: 0 4px 14px rgba(0,0,0,.6);
             padding: 2px 0; min-width: 190px; color: var(--pp-text); }
    .item { position: relative; display: flex; align-items: center; height: 22px; padding: 0 8px 0 2px; white-space: nowrap; cursor: default; }
    .item:hover:not(.disabled), .item.open { background: var(--pp-accent); color: #fff; }
    .item.disabled { color: #77797e; }
    .check { width: 18px; display: inline-flex; justify-content: center; font-size: 11px; }
    .ico { margin-right: 6px; font-size: 11px; }
    .label { flex: 1; padding-right: 24px; }
    .shortcut { color: var(--pp-text-dim); font-size: 11px; padding-left: 16px; }
    .item:hover:not(.disabled) .shortcut { color: #dbe9f7; }
    .arrow { width: 14px; font-size: 10px; display: inline-flex; justify-content: flex-end; }
    .sep { height: 1px; background: #4a4b4f; margin: 3px 6px; }
    .flyout { position: absolute; left: 100%; top: -3px; z-index: 5; }
  `],
})
export class MenuPanelComponent {
  readonly items = input.required<MenuItem[]>();
  readonly picked = output<MenuItem>();
  readonly open = signal<number | null>(null);

  activate(item: MenuItem, index: number): void {
    if (item.disabled) return;
    if (item.children) { this.open.set(index); return; }
    this.picked.emit(item);
  }
}
