import { SegMask, sliceAt } from './seg-parse';

/** How the AI mask is drawn. Colours are per segment number; `hidden` segments are skipped. */
export interface MaskStyle {
  visible: boolean;
  /** 0–1 opacity of the fill. */
  opacity: number;
  fill: boolean;
  outline: boolean;
  hidden: ReadonlySet<number>;
  colors: ReadonlyMap<number, readonly [number, number, number]>;
}

/** The part of a Cornerstone viewport the layer needs. */
export interface PlaneViewport {
  canvasToWorld(p: [number, number]): ArrayLike<number>;
}

export interface MaskSource {
  viewport: PlaneViewport | null;
  mask: SegMask | null;
  style: MaskStyle;
}

const MAX_CELLS = 700_000;

/**
 * A transparent canvas laid over one Cornerstone viewport that paints the AI segmentation.
 *
 * The mask is sampled per screen cell from patient coordinates, so the same code serves an axial stack and a
 * reformatted MPR plane: any viewport whose canvas→world map is affine (every parallel-projection view) works. The
 * layer follows pan, zoom, rotation, flips and slice changes because it asks the viewport where each cell is.
 */
export class MaskLayer {
  private readonly canvas: HTMLCanvasElement;
  private frame = 0;
  private disposed = false;

  constructor(private readonly host: HTMLElement, private readonly source: () => MaskSource) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pp-mask-layer';
    this.canvas.setAttribute('aria-hidden', 'true');
    Object.assign(this.canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex: '2' });
    const cs = host.querySelector('canvas');
    if (cs) cs.after(this.canvas); else host.appendChild(this.canvas);
  }

  /** Redraws on the next animation frame; many calls in one frame cost one draw. */
  redraw(): void {
    if (this.disposed || this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw(); });
  }

  dispose(): void {
    this.disposed = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    this.canvas.remove();
  }

  private clear(): void {
    this.canvas.getContext('2d')?.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  private draw(): void {
    if (this.disposed) return;
    const { viewport, mask, style } = this.source();
    const rect = this.host.getBoundingClientRect();
    const W = Math.round(rect.width), H = Math.round(rect.height);
    if (!viewport || !mask || !style.visible || W < 8 || H < 8 || (!style.fill && !style.outline)) { this.clear(); return; }

    const step = Math.max(1, Math.ceil(Math.sqrt((W * H) / MAX_CELLS)));
    const gw = Math.ceil(W / step), gh = Math.ceil(H / step);
    let p0: ArrayLike<number>, px: ArrayLike<number>, py: ArrayLike<number>;
    try {
      p0 = viewport.canvasToWorld([0, 0]);
      px = viewport.canvasToWorld([100, 0]);
      py = viewport.canvasToWorld([0, 100]);
    } catch {
      this.clear();
      return;
    }
    // Canvas → world is affine in a parallel projection: two direction vectors give every cell.
    const ex = [(px[0] - p0[0]) / 100 * step, (px[1] - p0[1]) / 100 * step, (px[2] - p0[2]) / 100 * step];
    const ey = [(py[0] - p0[0]) / 100 * step, (py[1] - p0[1]) / 100 * step, (py[2] - p0[2]) / 100 * step];
    if (![...ex, ...ey, p0[0], p0[1], p0[2]].every(Number.isFinite)) { this.clear(); return; }

    const m = mask;
    const rel0 = [p0[0] - m.origin[0] + (ex[0] + ey[0]) / 2, p0[1] - m.origin[1] + (ex[1] + ey[1]) / 2, p0[2] - m.origin[2] + (ex[2] + ey[2]) / 2];
    const dotv = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // Per-cell increments of the three mask coordinates (column, row, slice distance).
    // Image Position (Patient) is the centre of the first voxel, so voxel k spans k-0.5 … k+0.5.
    const c0 = dotv(rel0, m.rowCos) / m.columnSpacing + 0.5, cx = dotv(ex, m.rowCos) / m.columnSpacing, cy = dotv(ey, m.rowCos) / m.columnSpacing;
    const r0 = dotv(rel0, m.colCos) / m.rowSpacing + 0.5, rx = dotv(ex, m.colCos) / m.rowSpacing, ry = dotv(ey, m.colCos) / m.rowSpacing;
    const d0 = dotv(rel0, m.normal) + dotv(m.origin, m.normal), dx = dotv(ex, m.normal), dy = dotv(ey, m.normal);

    const labels = new Uint8Array(gw * gh);
    let slice = null as ReturnType<typeof sliceAt>;
    let any = false;
    const tol = m.sliceThickness / 2;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const d = d0 + x * dx + y * dy;
        if (!slice || Math.abs(slice.dist - d) > tol) { slice = sliceAt(m, d); if (!slice) continue; }
        const col = Math.floor(c0 + x * cx + y * cy), row = Math.floor(r0 + x * rx + y * ry);
        if (col < 0 || row < 0 || col >= m.columns || row >= m.rows) continue;
        const v = slice.labels[row * m.columns + col];
        if (v && !style.hidden.has(v)) { labels[y * gw + x] = v; any = true; }
      }
    }
    if (!any) { this.clear(); return; }

    if (this.canvas.width !== gw || this.canvas.height !== gh) { this.canvas.width = gw; this.canvas.height = gh; }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const img = ctx.createImageData(gw, gh);
    const fillA = style.fill ? Math.round(Math.min(1, Math.max(0, style.opacity)) * 255) : 0;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x;
        const v = labels[i];
        if (!v) continue;
        const rgb = style.colors.get(v) ?? [255, 90, 90];
        const edge = style.outline && (x === 0 || y === 0 || x === gw - 1 || y === gh - 1 || labels[i - 1] !== v || labels[i + 1] !== v || labels[i - gw] !== v || labels[i + gw] !== v);
        const a = edge ? 255 : fillA;
        if (!a) continue;
        const o = i * 4;
        img.data[o] = rgb[0]; img.data[o + 1] = rgb[1]; img.data[o + 2] = rgb[2]; img.data[o + 3] = a;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
}
