import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { MenuItem } from './menu.model';
import { MenuService } from './menu.service';

export interface TopMenu {
  label: string;
  items: () => MenuItem[];
}

/** Horizontal menu bar (File, Edit, View …). Once one drop-down is open, hovering switches menus. */
@Component({
  selector: 'pp-menubar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bar" role="menubar">
      @for (m of menus(); track m.label; let i = $index) {
        <button type="button" class="top" role="menuitem" [class.active]="active() === i"
                (click)="toggle(i, $event)" (mouseenter)="hover(i, $event)">{{ m.label }}</button>
      }
    </div>`,
  styles: [`
    .bar { display: flex; background: var(--pp-bg-window); height: 24px; align-items: stretch; }
    .top { background: none; border: 0; padding: 0 9px; font-size: 12px; color: var(--pp-text); cursor: default; }
    .top:hover, .top.active { background: #4a4b50; }
  `],
})
export class MenubarComponent {
  readonly menus = input.required<TopMenu[]>();
  readonly active = signal<number | null>(null);
  private readonly menuService = inject(MenuService);

  toggle(index: number, ev: Event): void {
    if (this.active() === index) { this.menuService.close(); this.active.set(null); return; }
    this.show(index, ev.currentTarget as HTMLElement);
  }

  hover(index: number, ev: Event): void {
    if (this.active() !== null && this.active() !== index) this.show(index, ev.currentTarget as HTMLElement);
  }

  private show(index: number, el: HTMLElement): void {
    this.active.set(index);
    this.menuService.open(el, this.menus()[index].items(), { below: true, onClose: () => { if (this.active() === index) this.active.set(null); } });
  }
}
