import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * Coloured tile with a rounded progress ring and "current/max" in the centre
 * (cdk-admin round-progressbar style), pure SVG.
 */
@Component({
  selector: 'app-ring-progress',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ring-tile mat-elevation-z4" [style.background]="boxColor()">
      <h3 class="ring-title">{{ title() }}</h3>
      <svg viewBox="0 0 260 260" class="ring" role="img"
           [attr.aria-label]="title() + ': ' + display()">
        <circle cx="130" cy="130" [attr.r]="R" fill="none"
                [attr.stroke]="trackColor()" stroke-width="30" />
        <circle class="arc" cx="130" cy="130" [attr.r]="R" fill="none"
                [attr.stroke]="ringColor()" stroke-width="30" stroke-linecap="round"
                transform="translate(130 130) rotate(-90) scale(1 -1) translate(-130 -130)"
                [style.--dash]="dash()" [style.--circ]="C"
                [attr.stroke-dasharray]="dash() + ' ' + C" />
        <text x="130" y="142" text-anchor="middle" class="ring-text">{{ display() }}</text>
      </svg>
      @if (caption()) {
        <p class="ring-caption">{{ caption() }}</p>
      }
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; }
    .ring-tile {
      height: 100%;
      padding: 16px 16px 20px;
      color: #fff;
      display: flex;
      flex-direction: column;
      align-items: center;
      transition: transform .6s cubic-bezier(.165, .84, .44, 1), box-shadow .6s;
    }
    .ring-tile:hover { transform: translateY(-4px); box-shadow: 0 16px 20px rgba(0, 0, 0, .16); }
    .ring-title { font-size: 1.35rem; font-weight: 400; letter-spacing: .5px; margin: 4px 0 12px; text-align: center; }
    .ring { width: 78%; max-width: 230px; height: auto; display: block; }
    .arc { animation: sweep 1s cubic-bezier(.45, 0, .2, 1) both; }
    @keyframes sweep {
      from { stroke-dasharray: 0 var(--circ); }
      to   { stroke-dasharray: var(--dash) var(--circ); }
    }
    .ring-text { font-size: 34px; font-weight: 300; fill: #fff; }
    .ring-caption { margin-top: 10px; font-size: .78rem; opacity: .85; text-align: center; }
  `],
})
export class RingProgressComponent {
  readonly title = input.required<string>();
  /** null = data not available to this user (shows "—"). */
  readonly current = input<number | null>(null);
  readonly max = input<number | null>(null);
  readonly ringColor = input<string>('#B1A7FF');
  readonly trackColor = input<string>('#FFF968');
  readonly boxColor = input<string>('#7986CB');
  readonly caption = input<string>('');

  readonly R = 100;
  readonly C = 2 * Math.PI * 100;

  readonly display = computed(() => {
    const cur = this.current();
    const max = this.max();
    return cur == null || max == null ? '—' : `${cur}/${max}`;
  });

  readonly dash = computed(() => {
    const cur = this.current() ?? 0;
    const max = this.max() ?? 0;
    const frac = max > 0 ? Math.min(1, Math.max(0, cur / max)) : 0;
    return +(frac * this.C).toFixed(2);
  });
}
