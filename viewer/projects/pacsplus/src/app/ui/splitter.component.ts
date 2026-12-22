import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output } from '@angular/core';

/** Pixels a key press moves the divider (Shift = a large step); the edge of a table column moves in finer steps. */
const STEP = 16;
const BIG_STEP = 64;
const EDGE_STEP = 8;
const EDGE_BIG_STEP = 32;

/**
 * A draggable divider between two panes. It only reports movement: `dragMove` carries the distance from where the
 * drag began, so the owner decides which size changes and how far it may go. Works with the mouse, touch and pen
 * (pointer events), and from the keyboard (arrow keys); a double-click asks for the default size.
 *
 * `vertical` is a vertical bar that resizes the panes beside it; `horizontal` is a horizontal bar that resizes the
 * panes above and below it.
 *
 * `variant="edge"` is the thin grab area on the right edge of a table's column header (the parent must be positioned):
 * invisible until hovered, with finer keyboard steps. Its clicks never reach the header, so a drag does not sort.
 */
@Component({
  selector: 'pp-splitter',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="grip" aria-hidden="true"></span>`,
  host: {
    role: 'separator',
    tabindex: '0',
    '[attr.aria-orientation]': 'orientation() === "vertical" ? "vertical" : "horizontal"',
    '[attr.aria-label]': 'label()',
    '[class.vertical]': 'orientation() === "vertical"',
    '[class.horizontal]': 'orientation() === "horizontal"',
    '[class.edge]': 'variant() === "edge"',
    '[class.dragging]': 'active',
    '(pointerdown)': 'down($event)',
    '(pointermove)': 'move($event)',
    '(pointerup)': 'up($event)',
    '(pointercancel)': 'up($event)',
    '(lostpointercapture)': 'up($event)',
    '(click)': '$event.stopPropagation()',
    '(dblclick)': 'reset.emit()',
    '(keydown)': 'key($event)',
  },
  styles: [`
    :host { display: flex; flex: none; align-items: center; justify-content: center; touch-action: none; user-select: none;
            background: linear-gradient(90deg, #2a2b2e, #3a3b3f 45%, #2a2b2e); }
    :host(.vertical) { width: 6px; align-self: stretch; cursor: col-resize; }
    :host(.horizontal) { height: 6px; align-self: stretch; cursor: row-resize; background: linear-gradient(#2a2b2e, #3a3b3f 45%, #2a2b2e); }
    :host(:hover), :host(.dragging) { background: #3d8fd8; }
    :host(.edge) { position: absolute; top: 0; right: 0; bottom: 0; width: 7px; background: transparent; z-index: 2; }
    :host(.edge:hover), :host(.edge.dragging) { background: rgba(61, 143, 216, .7); }
    :host(.edge) .grip { display: none; }
    :host(:focus-visible) { outline: 1px solid #66b0f0; outline-offset: -1px; }
    .grip { display: block; background: rgba(255, 255, 255, .35); border-radius: 1px; pointer-events: none; }
    :host(.vertical) .grip { width: 2px; height: 28px; }
    :host(.horizontal) .grip { height: 2px; width: 28px; }
  `],
})
export class SplitterComponent {
  readonly orientation = input<'vertical' | 'horizontal'>('vertical');
  /** Accessible name, e.g. "Resize the report controls". */
  readonly label = input('');
  readonly variant = input<'bar' | 'edge'>('bar');

  /** A drag began. */
  readonly dragStart = output<void>();
  /** Distance in px, along the axis, from where the drag began. */
  readonly dragMove = output<number>();
  /** The drag finished. */
  readonly dragEnd = output<void>();
  /** A key press: px to move the divider (negative = left or up). */
  readonly nudge = output<number>();
  /** Back to the default size (double-click). */
  readonly reset = output<void>();

  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected active = false;
  private origin = 0;
  private pointerId = -1;

  private axis(ev: PointerEvent): number {
    return this.orientation() === 'vertical' ? ev.clientX : ev.clientY;
  }

  protected down(ev: PointerEvent): void {
    if (ev.button !== 0 || this.active) return;
    ev.preventDefault();
    this.active = true;
    this.origin = this.axis(ev);
    this.pointerId = ev.pointerId;
    try { this.el.setPointerCapture(ev.pointerId); } catch { /* a pointer that is already gone: the drag just ends */ }
    this.dragStart.emit();
  }

  protected move(ev: PointerEvent): void {
    if (!this.active || ev.pointerId !== this.pointerId) return;
    this.dragMove.emit(this.axis(ev) - this.origin);
  }

  protected up(ev: PointerEvent): void {
    if (!this.active || ev.pointerId !== this.pointerId) return;
    this.active = false;
    this.pointerId = -1;
    try { this.el.releasePointerCapture(ev.pointerId); } catch { /* already released */ }
    this.dragEnd.emit();
  }

  protected key(ev: KeyboardEvent): void {
    const vertical = this.orientation() === 'vertical';
    const back = vertical ? 'ArrowLeft' : 'ArrowUp';
    const forward = vertical ? 'ArrowRight' : 'ArrowDown';
    if (ev.key !== back && ev.key !== forward) return;
    ev.preventDefault();
    const edge = this.variant() === 'edge';
    const step = ev.shiftKey ? (edge ? EDGE_BIG_STEP : BIG_STEP) : (edge ? EDGE_STEP : STEP);
    this.nudge.emit(ev.key === forward ? step : -step);
  }
}
