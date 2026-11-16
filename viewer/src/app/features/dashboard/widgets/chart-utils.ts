/**
 * Small, dependency-free helpers shared by the dashboard SVG charts.
 */

export interface Point {
  x: number;
  y: number;
}

/**
 * Returns a "nice" axis maximum and step for integer counts.
 * e.g. max 37 → { max: 40, step: 10 }, max 3 → { max: 3, step: 1 }.
 */
export function niceScale(maxValue: number, ticks = 5): { max: number; step: number } {
  if (!Number.isFinite(maxValue) || maxValue <= 0) {
    return { max: ticks, step: 1 };
  }
  const rough = maxValue / ticks;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const normalised = rough / magnitude;
  const nice =
    normalised <= 1 ? 1 : normalised <= 2 ? 2 : normalised <= 2.5 ? 2.5 : normalised <= 5 ? 5 : 10;
  const step = Math.max(1, nice * magnitude);
  return { max: Math.ceil(maxValue / step) * step, step };
}

/** Tick values 0, step, 2·step … max. */
export function tickValues(max: number, step: number): number[] {
  const out: number[] = [];
  for (let v = 0; v <= max + 1e-9; v += step) {
    out.push(Math.round(v * 100) / 100);
  }
  return out;
}

/** Straight polyline path through the points. */
export function linePath(points: Point[]): string {
  return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

/** Smooth Catmull-Rom → cubic Bézier path through the points. */
export function smoothPath(points: Point[]): string {
  if (points.length < 2) {
    return linePath(points);
  }
  let d = `M${points[0].x.toFixed(1)},${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

/** Closes a line path down to the baseline so it can be filled as an area. */
export function areaPath(line: string, points: Point[], baselineY: number): string {
  if (points.length === 0) {
    return '';
  }
  const first = points[0];
  const last = points[points.length - 1];
  return `${line} L${last.x.toFixed(1)},${baselineY} L${first.x.toFixed(1)},${baselineY} Z`;
}
