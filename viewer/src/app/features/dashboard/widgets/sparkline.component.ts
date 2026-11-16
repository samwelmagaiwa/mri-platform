import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { areaPath, Point, smoothPath } from './chart-utils';

/**
 * Smooth filled sparkline used inside coloured tiles (cdk-admin "Live Share Value" style).
 */
@Component({
  selector: 'app-sparkline',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" preserveAspectRatio="none" class="spark" aria-hidden="true">
      <path class="fill" [attr.d]="area()" />
      <path class="stroke" [attr.d]="line()" />
      @for (p of points(); track $index) {
        <circle class="dot" [attr.cx]="p.x" [attr.cy]="p.y" r="3">
          <title>{{ labels()[$index] }}: {{ values()[$index] }}</title>
        </circle>
      }
    </svg>
  `,
  styles: [`
    :host { display: block; }
    .spark { width: 100%; height: 100%; display: block; }
    .fill { fill: rgba(0, 0, 0, .14); }
    .stroke { fill: none; stroke: rgba(0, 0, 0, .18); stroke-width: 2; vector-effect: non-scaling-stroke; }
    .dot { fill: rgba(0, 0, 0, .22); }
  `],
})
export class SparklineComponent {
  readonly values = input.required<number[]>();
  readonly labels = input<string[]>([]);

  readonly W = 300;
  readonly H = 120;

  readonly points = computed<Point[]>(() => {
    const vals = this.values();
    if (vals.length === 0) {
      return [];
    }
    const max = Math.max(1, ...vals);
    const min = Math.min(0, ...vals);
    const top = 14;
    const bottom = this.H - 18;
    return vals.map((v, i) => ({
      x: vals.length === 1 ? this.W / 2 : (this.W * i) / (vals.length - 1),
      y: bottom - ((v - min) / (max - min || 1)) * (bottom - top),
    }));
  });

  readonly line = computed(() => smoothPath(this.points()));
  readonly area = computed(() => areaPath(this.line(), this.points(), this.H));
}
