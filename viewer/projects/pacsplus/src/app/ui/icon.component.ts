import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ICONS } from './icons';

/** Renders one of the bundled icons. The markup comes from our own constant table, never from user input. */
@Component({
  selector: 'pp-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
                  stroke-linecap="round" stroke-linejoin="round" [innerHTML]="markup()" aria-hidden="true"></svg>`,
  styles: [`
    :host { display: inline-flex; width: 1.4em; height: 1.4em; }
    svg { width: 100%; height: 100%; }
    /* Closed shapes get a translucent fill, so the glyphs read as solid icons rather than wire outlines. */
    :host ::ng-deep svg :is(rect, circle, ellipse, [data-fill]):not([fill]) { fill: currentColor; fill-opacity: .24; }
  `],
})
export class IconComponent {
  readonly name = input.required<string>();
  private readonly sanitizer = inject(DomSanitizer);
  readonly markup = computed<SafeHtml>(() => this.sanitizer.bypassSecurityTrustHtml(ICONS[this.name()] ?? ICONS['image']));
}
