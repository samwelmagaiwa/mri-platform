import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IconComponent } from './icon.component';

/** Title bar + body + footer slot shared by every dialog (dark title bar, red close button). */
@Component({
  selector: 'pp-dialog-frame',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="frame" role="dialog" aria-modal="true" [attr.aria-label]="title()">
      <div class="title">
        <span class="text">{{ title() }}</span>
        <button type="button" class="x" (click)="closed.emit()" aria-label="Close"><pp-icon name="close" /></button>
      </div>
      <div class="body"><ng-content /></div>
      <div class="footer"><ng-content select="[footer]" /></div>
    </div>`,
  styles: [`
    .frame { background: #3c3d41; border: 1px solid #000; box-shadow: 0 8px 30px rgba(0,0,0,.7); color: var(--pp-text); min-width: 280px; }
    .title { display: flex; align-items: center; justify-content: center; position: relative; height: 22px;
             background: linear-gradient(#55565b, #3c3d41); border-bottom: 1px solid #000; font-size: 12px; color: #cfd0d3; }
    .x { position: absolute; right: 4px; top: 3px; width: 16px; height: 16px; border-radius: 50%; border: 1px solid #5a1010;
         background: radial-gradient(circle at 30% 30%, #ff8a80, #c62828); color: #fff; padding: 2px; display: inline-flex; font-size: 9px; cursor: default; }
    .body { padding: 12px 14px; }
    .footer { display: flex; justify-content: flex-end; gap: 8px; padding: 0 14px 12px; }
    .footer:empty { display: none; }
  `],
})
export class DialogFrameComponent {
  readonly title = input.required<string>();
  readonly closed = output<void>();
}
