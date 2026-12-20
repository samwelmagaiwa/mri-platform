import { Injectable, Injector, inject } from '@angular/core';
import { Overlay, OverlayRef } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import { MenuItem } from './menu.model';
import { MenuPanelComponent } from './menu-panel.component';

type Anchor = { x: number; y: number } | HTMLElement;

/** Opens menus (context menus and menu-bar drop-downs) as CDK overlays; one menu at a time. */
@Injectable({ providedIn: 'root' })
export class MenuService {
  private readonly overlay = inject(Overlay);
  private readonly injector = inject(Injector);
  private ref: OverlayRef | null = null;

  open(anchor: Anchor, items: MenuItem[], opts: { below?: boolean; onClose?: () => void } = {}): void {
    this.close();
    const origin = anchor instanceof HTMLElement ? anchor : { x: anchor.x, y: anchor.y };
    const below = opts.below ?? anchor instanceof HTMLElement;
    const positions = below
      ? [{ originX: 'start' as const, originY: 'bottom' as const, overlayX: 'start' as const, overlayY: 'top' as const },
         { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const }]
      : [{ originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'top' as const },
         { originX: 'start' as const, originY: 'top' as const, overlayX: 'end' as const, overlayY: 'top' as const },
         { originX: 'start' as const, originY: 'top' as const, overlayX: 'start' as const, overlayY: 'bottom' as const },
         { originX: 'start' as const, originY: 'top' as const, overlayX: 'end' as const, overlayY: 'bottom' as const }];
    const ref = this.overlay.create({
      positionStrategy: this.overlay.position().flexibleConnectedTo(origin).withPositions(positions).withPush(true),
      scrollStrategy: this.overlay.scrollStrategies.close(),
      hasBackdrop: true,
      backdropClass: 'cdk-overlay-transparent-backdrop',
    });
    const cmp = ref.attach(new ComponentPortal(MenuPanelComponent, null, this.injector));
    cmp.setInput('items', items);
    cmp.instance.picked.subscribe((item) => {
      this.close();
      item.run?.();
    });
    ref.backdropClick().subscribe(() => this.close());
    ref.backdropElement?.addEventListener('contextmenu', (e) => { e.preventDefault(); this.close(); });
    ref.keydownEvents().subscribe((e) => { if (e.key === 'Escape') this.close(); });
    ref.detachments().subscribe(() => opts.onClose?.());
    this.ref = ref;
  }

  close(): void {
    this.ref?.dispose();
    this.ref = null;
  }

  get isOpen(): boolean {
    return this.ref !== null;
  }
}
