import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Window title strip. In Electron the window uses a hidden native title bar with the system
 * buttons overlaid on the right, so this strip is the drag handle and leaves room for them.
 */
@Component({
  selector: 'pp-titlebar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="bar"><span class="title">{{ title() }}</span></div>`,
  styles: [`
    .bar { height: 28px; display: flex; align-items: center; justify-content: center; background: var(--pp-bg-window);
           -webkit-app-region: drag; padding-right: env(titlebar-area-x, 0); color: #bdbfc3; font-size: 12px;
           border-bottom: 1px solid #000; }
    .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `],
})
export class TitlebarComponent {
  readonly title = input.required<string>();
}
