import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { areaPath, linePath, niceScale, Point, tickValues } from './chart-utils';

/**
 * Filled line ("area") chart with point markers (cdk-admin "Assignments Graph" style), pure SVG.
 */
@Component({
  selector: 'app-area-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" class="chart" role="img" [attr.aria-label]="ariaLabel()">
      @for (t of ticks(); track t) {
        <line class="grid" [attr.x1]="padL" [attr.x2]="W - padR" [attr.y1]="y(t)" [attr.y2]="y(t)" />
        <text class="axis-label" [attr.x]="padL - 8" [attr.y]="y(t) + 4" text-anchor="end">{{ t }}</text>
      }
      @for (p of points(); track $index) {
        <line class="grid" [attr.x1]="p.x" [attr.x2]="p.x" [attr.y1]="padT" [attr.y2]="H - padB" />
        <text class="axis-label" [attr.x]="p.x" [attr.y]="H - padB + 22" text-anchor="middle">{{ labels()[$index] }}</text>
      }

      <path class="area" [attr.d]="area()" [attr.fill]="color()" />
      <path class="line" [attr.d]="line()" [attr.stroke]="color()" />

      @for (p of points(); track $index) {
        <circle class="dot" [attr.cx]="p.x" [attr.cy]="p.y" r="4.5" [attr.fill]="color()">
          <title>{{ labels()[$index] }}: {{ values()[$index] }}</title>
        </circle>
      }
      <line class="axis" [attr.x1]="padL" [attr.x2]="W - padR" [attr.y1]="H - padB" [attr.y2]="H - padB" />
    </svg>
  `,
  styles: [`
    :host { display: block; }
    .chart { width: 100%; height: auto; display: block; overflow: visible; }
    .grid { stroke: #e6e6e6; stroke-width: 1; }
    .axis { stroke: #bdbdbd; stroke-width: 1; }
    .axis-label { font-size: 13px; fill: #666; font-family: inherit; }
    .area { opacity: .35; animation: fade .9s ease both; }
    .line { fill: none; stroke-width: 2.5; stroke-linejoin: round; opacity: .85; }
    .dot { stroke: #fff; stroke-width: 1.5; opacity: .9; }
    .dot:hover { r: 7; }
    @keyframes fade { from { opacity: 0; } to { opacity: .35; } }
  `],
})
export class AreaChartComponent {
  readonly labels = input.required<string[]>();
  readonly values = input.required<number[]>();
  readonly color = input<string>('#7986CB');
  readonly ariaLabel = input<string>('Area chart');

  readonly W = 1000;
  readonly H = 300;
  readonly padL = 48;
  readonly padR = 20;
  readonly padT = 12;
  readonly padB = 34;

  private readonly scale = computed(() => niceScale(Math.max(0, ...this.values())));
  readonly ticks = computed(() => tickValues(this.scale().max, this.scale().step));

  readonly points = computed<Point[]>(() => {
    const vals = this.values();
    const n = vals.length;
    const plotW = this.W - this.padL - this.padR;
    return vals.map((v, i) => ({
      x: this.padL + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1)),
      y: this.y(v),
    }));
  });

  readonly line = computed(() => linePath(this.points()));
  readonly area = computed(() => areaPath(this.line(), this.points(), this.H - this.padB));

  y(value: number): number {
    const plotH = this.H - this.padT - this.padB;
    return this.padT + plotH * (1 - value / this.scale().max);
  }
}
