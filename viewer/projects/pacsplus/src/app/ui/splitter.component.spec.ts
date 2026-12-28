import { Component, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SplitterComponent } from './splitter.component';

@Component({
    imports: [SplitterComponent],
    changeDetection: ChangeDetectionStrategy.Eager,
    template: `<div (click)="log.push('parent click')"><pp-splitter [orientation]="orientation" [variant]="variant" label="Resize"
      (dragStart)="log.push('start')" (dragMove)="log.push('move ' + $event)" (dragEnd)="log.push('end')"
      (nudge)="log.push('nudge ' + $event)" (reset)="log.push('reset')" /></div>`
})
class HostComponent {
  orientation: 'vertical' | 'horizontal' = 'vertical';
  variant: 'bar' | 'edge' = 'bar';
  log: string[] = [];
}

function setup(orientation: 'vertical' | 'horizontal' = 'vertical', variant: 'bar' | 'edge' = 'bar') {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.componentInstance.orientation = orientation;
  fixture.componentInstance.variant = variant;
  fixture.detectChanges();
  const el = fixture.nativeElement.querySelector('pp-splitter') as HTMLElement;
  return { fixture, el, log: fixture.componentInstance.log };
}

const pointer = (type: string, x: number, y: number, id = 1, button = 0) =>
  new PointerEvent(type, { clientX: x, clientY: y, pointerId: id, button, bubbles: true, cancelable: true });

describe('SplitterComponent', () => {
  it('is an accessible, focusable separator', () => {
    const { el } = setup();
    expect(el.getAttribute('role')).toBe('separator');
    expect(el.getAttribute('aria-orientation')).toBe('vertical');
    expect(el.getAttribute('aria-label')).toBe('Resize');
    expect(el.tabIndex).toBe(0);
  });

  it('reports the distance from where a vertical drag began, along x', () => {
    const { el, log } = setup('vertical');
    el.dispatchEvent(pointer('pointerdown', 100, 50));
    el.dispatchEvent(pointer('pointermove', 130, 90));
    el.dispatchEvent(pointer('pointermove', 80, 10));
    el.dispatchEvent(pointer('pointerup', 80, 10));
    expect(log).toEqual(['start', 'move 30', 'move -20', 'end']);
  });

  it('reports the distance along y for a horizontal divider', () => {
    const { el, log } = setup('horizontal');
    el.dispatchEvent(pointer('pointerdown', 100, 50));
    el.dispatchEvent(pointer('pointermove', 400, 75));
    expect(log).toEqual(['start', 'move 25']);
  });

  it('ignores movement when no drag is running, other buttons and other pointers', () => {
    const { el, log } = setup();
    el.dispatchEvent(pointer('pointermove', 10, 10));
    el.dispatchEvent(pointer('pointerdown', 10, 10, 1, 2));
    el.dispatchEvent(pointer('pointerdown', 10, 10, 1));
    el.dispatchEvent(pointer('pointermove', 50, 10, 2));
    el.dispatchEvent(pointer('pointerup', 50, 10, 2));
    expect(log).toEqual(['start']);
  });

  it('moves with the arrow keys that match its direction, and a big step with Shift', () => {
    const v = setup('vertical');
    v.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    v.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    v.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    expect(v.log).toEqual(['nudge 16', 'nudge -64']);
    const h = setup('horizontal');
    h.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    h.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(h.log).toEqual(['nudge 16']);
  });

  it('moves in finer steps as the edge of a table column', () => {
    const { el, log } = setup('vertical', 'edge');
    expect(el.classList.contains('edge')).toBeTrue();
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true, bubbles: true }));
    expect(log).toEqual(['nudge 8', 'nudge -32']);
  });

  it('keeps its clicks from reaching the header it sits in, so a drag does not sort', () => {
    const { el, log } = setup('vertical', 'edge');
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(log).toEqual([]);
  });

  it('asks for the default size on double-click', () => {
    const { el, log } = setup();
    el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(log).toEqual(['reset']);
  });
});
