import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { niceScale, tickValues } from './chart-utils';

export interface BarSeries {
  name: string;
  color: string;
  values: number[];
}

/**
 * Grouped vertical bar chart (cdk-admin "Sales Graph" style), pure SVG.
 */
@Component({
  selector: 'app-bar-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" class="chart" role="img" [attr.aria-label]="ariaLabel()">
      <!-- horizontal grid + y labels -->
      @for (t of ticks(); track t) {
        <line class="grid" [attr.x1]="padL" [attr.x2]="W - padR" [attr.y1]="y(t)" [attr.y2]="y(t)" />
        <text class="axis-label" [attr.x]="padL - 8" [attr.y]="y(t) + 4" text-anchor="end">{{ t }}</text>
      }

      <!-- vertical separators between groups -->
      @for (g of groups(); track g.label; let i = $index) {
        <line class="grid" [attr.x1]="g.x" [attr.x2]="g.x" [attr.y1]="padT" [attr.y2]="H - padB" />
      }
      <line class="grid" [attr.x1]="W - padR" [attr.x2]="W - padR" [attr.y1]="padT" [attr.y2]="H - padB" />

      <!-- bars -->
      @for (g of groups(); track g.label) {
        @for (b of g.bars; track b.name) {
          <rect class="bar" [attr.x]="b.x" [attr.y]="b.y" [attr.width]="b.w" [attr.height]="b.h" [attr.fill]="b.color">
            <title>{{ g.label }} · {{ b.name }}: {{ b.value }}</title>
          </rect>
        }
        <text class="axis-label x" [attr.x]="g.cx" [attr.y]="H - padB + 20" text-anchor="middle">{{ g.label }}</text>
      }

      <!-- axis -->
      <line class="axis" [attr.x1]="padL" [attr.x2]="W - padR" [attr.y1]="H - padB" [attr.y2]="H - padB" />
    </svg>

    @if (series().length > 1) {
      <div class="legend">
        @for (s of series(); track s.name) {
          <span class="legend-item"><i [style.background]="s.color"></i>{{ s.name }}</span>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .chart { width: 100%; height: auto; display: block; overflow: visible; }
    .grid { stroke: #e6e6e6; stroke-width: 1; }
    .axis { stroke: #bdbdbd; stroke-width: 1; }
    .axis-label { font-size: 13px; fill: #666; font-family: inherit; }
    .bar {
      transform-box: fill-box;
      transform-origin: bottom;
      animation: grow .7s cubic-bezier(.165, .84, .44, 1) both;
      opacity: .9;
      transition: opacity .15s;
    }
    .bar:hover { opacity: 1; }
    @keyframes grow { from { transform: scaleY(0); } to { transform: scaleY(1); } }
    .legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 14px; margin-top: 6px; font-size: 12px; color: #666; }
    .legend-item { display: inline-flex; align-items: center; gap: 6px; }
    .legend-item i { width: 12px; height: 12px; border-radius: 2px; display: inline-block; }
  `],
})
export class BarChartComponent {
  readonly labels = input.required<string[]>();
  readonly series = input.required<BarSeries[]>();
  readonly ariaLabel = input<string>('Bar chart');

  readonly W = 480;
  readonly H = 280;
  readonly padL = 40;
  readonly padR = 8;
  readonly padT = 12;
  readonly padB = 34;

  private readonly scale = computed(() => {
    const all = this.series().flatMap((s) => s.values);
    return niceScale(Math.max(0, ...all));
  });

  readonly ticks = computed(() => tickValues(this.scale().max, this.scale().step));

  readonly groups = computed(() => {
    const labels = this.labels();
    const series = this.series();
    const n = Math.max(1, labels.length);
    const plotW = this.W - this.padL - this.padR;
    const groupW = plotW / n;
    const inner = groupW * 0.8;
    const barW = inner / Math.max(1, series.length);
    const baseline = this.H - this.padB;

    return labels.map((label, i) => {
      const gx = this.padL + groupW * i;
      return {
        label,
        x: gx,
        cx: gx + groupW / 2,
        bars: series.map((s, j) => {
          const value = s.values[i] ?? 0;
          const top = this.y(value);
          return {
            name: s.name,
            color: s.color,
            value,
            x: gx + (groupW - inner) / 2 + j * barW + 1,
            w: Math.max(1, barW - 2),
            y: top,
            h: Math.max(0, baseline - top),
          };
        }),
      };
    });
  });

  y(value: number): number {
    const plotH = this.H - this.padT - this.padB;
    return this.padT + plotH * (1 - value / this.scale().max);
  }
}
