import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { ValueProvider } from '@angular/core';

/**
 * CDK 21 draws overlays in the browser's top layer by default, above every z-index. That would hide the
 * idle-lock warning behind an open dialog, so dialogs and menus stay in the normal stacking order.
 */
export const overlayStacking: ValueProvider = { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } };
