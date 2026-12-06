import { Injectable, signal, TemplateRef } from '@angular/core';

/** Allows any page to inject controls into the shell's top toolbar row. */
@Injectable({ providedIn: 'root' })
export class ToolbarSlotService {
  readonly content = signal<TemplateRef<unknown> | null>(null);
}
