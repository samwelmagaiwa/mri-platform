import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

export interface DonutSegment {
  label: string;
  value: number;
  color: string;
}

interface Placed {
  label: string;
  value: number;
  color: string;
  dash: string;
  offset: number;
  // leader line
  ax: number; ay: number;   // on ring
  bx: number; by: number;   // elbow
  cx: number;               // label end x
  ly: number;               // label y (after de-collision)
  right: boolean;
}

/**
 * Doughnut chart with leader-line labels (cdk-admin style), pure SVG.
 */
@Component({
  selector: 'app-donut-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" class="chart" role="img" [attr.aria-label]="ariaLabel()">
      <!-- track -->
      <circle [attr.cx]="CX" [attr.cy]="CY" [attr.r]="R" fill="none" stroke="#eeeeee" [attr.stroke-width]="STROKE" />

      @for (s of placed(); track s.label) {
        <circle class="seg"
                [attr.cx]="CX" [attr.cy]="CY" [attr.r]="R" fill="none"
                [attr.stroke]="s.color" [attr.stroke-width]="STROKE"
                [attr.stroke-dasharray]="s.dash" [attr.stroke-dashoffset]="s.offset"
                [attr.transform]="'rotate(-90 ' + CX + ' ' + CY + ')'">
          <title>{{ s.label }}: {{ s.value }}</title>
        </circle>
        <polyline class="leader" [attr.stroke]="s.color"
                  [attr.points]="s.ax + ',' + s.ay + ' ' + s.bx + ',' + s.ly + ' ' + s.cx + ',' + s.ly" />
        <text class="seg-label" [attr.x]="s.right ? s.cx + 4 : s.cx - 4" [attr.y]="s.ly + 4"
              [attr.text-anchor]="s.right ? 'start' : 'end'">{{ s.label }} ({{ s.value }})</text>
      }

      <text class="center-num" [attr.x]="CX" [attr.y]="CY + 4" text-anchor="middle">{{ total() }}</text>
      <text class="center-label" [attr.x]="CX" [attr.y]="CY + 24" text-anchor="middle">{{ centerLabel() }}</text>
    </svg>
  `,
  styles: [`
    :host { display: block; }
    .chart { width: 100%; height: auto; display: block; overflow: visible; }
    .seg { transition: stroke-width .15s; animation: fade .8s ease both; }
    .seg:hover { stroke-width: 30; }
    .leader { fill: none; stroke-width: 1.2; opacity: .85; }
    .seg-label { font-size: 13px; fill: #333; font-family: Georgia, 'Times New Roman', serif; }
    .center-num { font-size: 28px; font-weight: 300; fill: #424242; }
    .center-label { font-size: 10px; letter-spacing: 1.5px; fill: #9e9e9e; }
    @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
  `],
})
export class DonutChartComponent {
  readonly segments = input.required<DonutSegment[]>();
  readonly centerLabel = input<string>('TOTAL');
  readonly ariaLabel = input<string>('Doughnut chart');

  readonly W = 500;
  readonly H = 300;
  readonly CX = 250;
  readonly CY = 150;
  readonly R = 72;
  readonly STROKE = 22;

  readonly total = computed(() => this.segments().reduce((sum, s) => sum + Math.max(0, s.value), 0));

  readonly placed = computed<Placed[]>(() => {
    const total = this.total();
    if (total <= 0) {
      return [];
    }
    const C = 2 * Math.PI * this.R;
    const outer = this.R + this.STROKE / 2 + 2;
    const elbow = this.R + this.STROKE / 2 + 26;
    let cumulative = 0;

    const items: Placed[] = this.segments()
      .filter((s) => s.value > 0)
      .map((s) => {
        const frac = s.value / total;
        const len = frac * C;
        const mid = (cumulative + frac / 2) * 2 * Math.PI; // radians clockwise from 12 o'clock
        const offset = -cumulative * C;
        cumulative += frac;
        const sin = Math.sin(mid);
        const cos = Math.cos(mid);
        const right = sin >= 0;
        return {
          label: s.label,
          value: s.value,
          color: s.color,
          // leave a 1.5px gap between segments when there is more than one
          dash: `${Math.max(0, len - (frac < 1 ? 1.5 : 0))} ${C}`,
          offset,
          ax: this.CX + outer * sin,
          ay: this.CY - outer * cos,
          bx: this.CX + elbow * sin,
          by: this.CY - elbow * cos,
          cx: right ? this.CX + this.R + 80 : this.CX - this.R - 80,
          ly: this.CY - elbow * cos,
          right,
        };
      });

    // Simple de-collision: keep labels on each side at least 18px apart.
    for (const side of [true, false]) {
      const group = items.filter((p) => p.right === side).sort((a, b) => a.by - b.by);
      for (let i = 1; i < group.length; i++) {
        if (group[i].ly - group[i - 1].ly < 18) {
          group[i].ly = group[i - 1].ly + 18;
        }
      }
      const overflow = group.length ? group[group.length - 1].ly - (this.H - 10) : 0;
      if (overflow > 0) {
        group.forEach((p) => (p.ly -= overflow));
      }
    }
    return items;
  });
}
