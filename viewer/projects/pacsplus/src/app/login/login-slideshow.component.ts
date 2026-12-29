import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';

/** The hospital's own photos (projects/pacsplus/public), in the order they are shown. */
export const LOGIN_SLIDES = ['login-slide-1.jpg', 'login-slide-2.jpg', 'login-slide-3.jpg'] as const;

/** How long each photo stays before the next one slides in. */
export const SLIDE_MS = 6000;

type SlideState = 'active' | 'leaving' | 'waiting';

/**
 * The moving background of the sign-in screen: each photo slides in from the right as the one before leaves to the
 * left, without end. A photo that cannot be loaded is left out; with none the screen stays plain.
 */
@Component({
    selector: 'pp-login-slideshow',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { 'aria-hidden': 'true' },
    template: `
    @for (src of slides(); track src) {
      <img [src]="src" alt="" [class]="stateOf($index)" (error)="drop(src)" />
    }`,
    styles: [`
    :host { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
    /* A waiting photo has no transition: it goes back to the right unseen. */
    img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform: translateX(100%); visibility: hidden; }
    img.active, img.leaving { visibility: visible; transition: transform 1.2s ease-in-out; }
    img.active { transform: translateX(0); }
    img.leaving { transform: translateX(-100%); }
    /* With animations turned off in Windows the photos still take turns, without the movement. */
    @media (prefers-reduced-motion: reduce) { img.active, img.leaving { transition: none; } }
  `]
})
export class LoginSlideshowComponent {
  readonly slides = signal<readonly string[]>(LOGIN_SLIDES);
  /** Photos shown so far; the one on screen is this modulo the number of photos. */
  private readonly step = signal(0);
  private readonly current = computed(() => this.step() % Math.max(this.slides().length, 1));

  constructor() {
    const timer = setInterval(() => this.step.update((n) => n + 1), SLIDE_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  stateOf(index: number): SlideState {
    if (index === this.current()) return 'active';
    const count = this.slides().length;
    // Nothing has left yet when the screen opens.
    return this.step() > 0 && index === (this.current() + count - 1) % count ? 'leaving' : 'waiting';
  }

  drop(src: string): void {
    this.slides.update((list) => list.filter((s) => s !== src));
  }
}
