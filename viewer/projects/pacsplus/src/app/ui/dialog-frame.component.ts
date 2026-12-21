import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, input, output, viewChild } from '@angular/core';
import { CdkDrag, CdkDragHandle } from '@angular/cdk/drag-drop';
import { IconComponent } from './icon.component';
import { TPipe } from '../core/i18n/t.pipe';

/**
 * Title bar + body + footer slot shared by every dialog (dark title bar, red close button).
 * The title bar moves the whole dialog (kept inside the window; double-click puts it back in the centre) and the
 * bottom-right corner resizes it, so a popup can be pushed aside to see the image or report behind it.
 */
@Component({
  selector: 'pp-dialog-frame',
  standalone: true,
  imports: [IconComponent, TPipe, CdkDrag, CdkDragHandle],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div #frame class="frame" role="dialog" aria-modal="true" [attr.aria-label]="title()"
         cdkDrag cdkDragRootElement=".cdk-overlay-pane" cdkDragBoundary=".cdk-global-overlay-wrapper">
      <div class="title" cdkDragHandle [title]="'dlg.moveHint' | t" (dblclick)="recentre()">
        <span class="text">{{ title() }}</span>
        <button type="button" class="x" (click)="closed.emit()" [attr.aria-label]="'common.close' | t"><pp-icon name="close" /></button>
      </div>
      <div class="body"><ng-content /></div>
      <div class="footer"><ng-content select="[footer]" /></div>
    </div>`,
  styles: [`
    .frame { background: #3c3d41; border: 1px solid #000; box-shadow: 0 8px 30px rgba(0,0,0,.7); color: var(--pp-text); min-width: 280px;
             display: flex; flex-direction: column; resize: both; overflow: hidden; max-width: 100vw; max-height: 100vh; }
    .title { display: flex; align-items: center; justify-content: center; position: relative; height: 22px;
             background: linear-gradient(#55565b, #3c3d41); border-bottom: 1px solid #000; font-size: 12px; color: #cfd0d3;
             flex: none; cursor: move; user-select: none; touch-action: none; }
    .x { position: absolute; right: 4px; top: 3px; width: 16px; height: 16px; border-radius: 50%; border: 1px solid #5a1010;
         background: radial-gradient(circle at 30% 30%, #ff8a80, #c62828); color: #fff; padding: 2px; display: inline-flex; font-size: 9px; cursor: default; }
    .body { padding: 12px 14px; flex: 1 1 auto; min-height: 0; overflow: auto; }
    .footer { flex: none; display: flex; justify-content: flex-end; gap: 8px; padding: 0 14px 12px; }
    .footer:empty { display: none; }
  `],
})
export class DialogFrameComponent {
  readonly title = input.required<string>();
  readonly closed = output<void>();
  private readonly drag = viewChild(CdkDrag);
  private readonly frame = viewChild<ElementRef<HTMLElement>>('frame');
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    afterNextRender(() => {
      const el = this.frame()?.nativeElement;
      if (!el || typeof ResizeObserver === 'undefined') return;
      let w = el.offsetWidth;
      let h = el.offsetHeight;
      const ro = new ResizeObserver(() => {
        const dw = el.offsetWidth - w;
        const dh = el.offsetHeight - h;
        w = el.offsetWidth;
        h = el.offsetHeight;
        if (dw || dh) this.keepCornerAndView(dw, dh);
      });
      ro.observe(el);
      this.destroyRef.onDestroy(() => ro.disconnect());
    });
  }

  /**
   * The overlay centres the dialog, so a bigger dialog would grow from the middle and push the title bar off the
   * window. Shifting by half the growth keeps the top-left corner where the user left it; the dialog is then kept
   * inside the window so its title bar can always be grabbed.
   */
  private keepCornerAndView(dw: number, dh: number): void {
    const drag = this.drag();
    const pane = this.frame()?.nativeElement.closest('.cdk-overlay-pane');
    if (!drag || !pane) return;
    const pos = drag.getFreeDragPosition();
    drag.setFreeDragPosition({ x: pos.x + dw / 2, y: pos.y + dh / 2 });
    const r = pane.getBoundingClientRect();
    const grab = 80; // always leave this much of the title bar inside the window
    let fixX = 0;
    if (r.right < grab) fixX = grab - r.right;
    else if (r.left > window.innerWidth - grab) fixX = window.innerWidth - grab - r.left;
    let fixY = 0;
    if (r.top < 0) fixY = -r.top;
    else if (r.top > window.innerHeight - 22) fixY = window.innerHeight - 22 - r.top;
    if (fixX || fixY) {
      const q = drag.getFreeDragPosition();
      drag.setFreeDragPosition({ x: q.x + fixX, y: q.y + fixY });
    }
  }

  /** Back to the centre of the window. */
  recentre(): void { this.drag()?.reset(); }
}
