/**
 * Pure geometry/statistics behind the special measuring tools (calibration, ROI → W/L, profile).
 * Everything works on plain numbers so it can be unit-tested without a renderer.
 */

export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

/** Raw pixel data of one frame (values already in modality units). */
export interface PixelFrame {
  data: ArrayLike<number>;
  cols: number;
  rows: number;
}

export const dist3 = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Bilinear sample at fractional pixel coordinates (x = column, y = row); clamps at the border. */
export function sampleAt(f: PixelFrame, x: number, y: number): number {
  const cx = Math.min(Math.max(x, 0), f.cols - 1);
  const cy = Math.min(Math.max(y, 0), f.rows - 1);
  const x0 = Math.floor(cx), y0 = Math.floor(cy);
  const x1 = Math.min(x0 + 1, f.cols - 1), y1 = Math.min(y0 + 1, f.rows - 1);
  const tx = cx - x0, ty = cy - y0;
  const v = (xx: number, yy: number) => f.data[yy * f.cols + xx];
  return v(x0, y0) * (1 - tx) * (1 - ty) + v(x1, y0) * tx * (1 - ty) + v(x0, y1) * (1 - tx) * ty + v(x1, y1) * tx * ty;
}

export interface Profile {
  values: number[];
  /** Length of the line in image pixels. */
  lengthPx: number;
}

/** Intensity along the segment a→b (image pixel coordinates), about one sample per pixel. */
export function profileAlong(f: PixelFrame, a: Vec2, b: Vec2, maxSamples = 1024): Profile | null {
  if (![...a, ...b].every(Number.isFinite) || f.cols < 1 || f.rows < 1) return null;
  const lengthPx = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(2, Math.min(maxSamples, Math.ceil(lengthPx) + 1));
  const values: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    values.push(sampleAt(f, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t));
  }
  return { values, lengthPx };
}

export interface RoiStats {
  min: number;
  max: number;
  mean: number;
  std: number;
  count: number;
}

/** What an image says about its pixel values, as far as telling tissue from filler needs it. */
export interface PixelMeaning {
  modality?: string;
  /** Pixel Padding Value (0028,0120) and Pixel Padding Range Limit (0028,0121), as stored in the file. */
  padding?: number;
  paddingLimit?: number;
  /** Pixel Representation 1: stored values are two's complement. */
  signed?: boolean;
  slope: number;
  intercept: number;
  /** Whether slope and intercept are already applied to the values in memory. */
  scaled: boolean;
}

/** Nothing scanned is this low on CT (air is -1000 HU); scanners fill what they did not scan with -2000 or less. */
export const CT_BLANK_BELOW_HU = -1500;

/**
 * Tells the filler of the part that was never scanned (outside a CT's circular field, behind a collimator) from image
 * values. Statistics over an ROI that reaches into it would be wrong, so they leave these values out.
 */
export function blankValueTest(m: PixelMeaning): (value: number) => boolean {
  const inMemory = (stored: number): number => {
    const v = m.signed && stored > 0x7fff ? stored - 0x10000 : stored;
    return m.scaled ? v * m.slope + m.intercept : v;
  };
  let low = NaN, high = NaN;
  if (m.padding !== undefined && Number.isFinite(m.padding)) {
    const a = inMemory(m.padding);
    const b = inMemory(m.paddingLimit ?? m.padding);
    low = Math.min(a, b) - 1e-3;
    high = Math.max(a, b) + 1e-3;
  }
  const ct = m.modality === 'CT';
  return (value) => (value >= low && value <= high) || (ct && (m.scaled ? value : value * m.slope + m.intercept) <= CT_BLANK_BELOW_HU);
}

/**
 * Statistics of the pixels inside an ROI. `rect` uses the bounding box of the given points,
 * `circle` takes the centre first and a point on the circumference second. Pixels `blank` accepts are left out.
 */
export function roiStats(f: PixelFrame, shape: 'rect' | 'circle', pts: readonly Vec2[], blank: (value: number) => boolean = () => false): RoiStats | null {
  if (pts.length < 2 || !pts.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) return null;
  let x0: number, x1: number, y0: number, y1: number;
  let inside: (x: number, y: number) => boolean;
  if (shape === 'rect') {
    x0 = Math.min(...pts.map((p) => p[0])); x1 = Math.max(...pts.map((p) => p[0]));
    y0 = Math.min(...pts.map((p) => p[1])); y1 = Math.max(...pts.map((p) => p[1]));
    inside = () => true;
  } else {
    const [c, e] = pts;
    const r = Math.hypot(e[0] - c[0], e[1] - c[1]);
    x0 = c[0] - r; x1 = c[0] + r; y0 = c[1] - r; y1 = c[1] + r;
    inside = (x, y) => (x - c[0]) ** 2 + (y - c[1]) ** 2 <= r * r;
  }
  const ix0 = Math.max(0, Math.ceil(x0)), ix1 = Math.min(f.cols - 1, Math.floor(x1));
  const iy0 = Math.max(0, Math.ceil(y0)), iy1 = Math.min(f.rows - 1, Math.floor(y1));
  let min = Infinity, max = -Infinity, sum = 0, sum2 = 0, count = 0;
  for (let y = iy0; y <= iy1; y++) {
    for (let x = ix0; x <= ix1; x++) {
      if (!inside(x, y)) continue;
      const v = f.data[y * f.cols + x];
      if (blank(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
      sum += v; sum2 += v * v; count++;
    }
  }
  if (count === 0) return null;
  const mean = sum / count;
  return { min, max, mean, std: Math.sqrt(Math.max(0, sum2 / count - mean * mean)), count };
}

/** Window (centre/width) that stretches an ROI's value range over the whole display range. */
export function windowFromRoi(s: RoiStats): { center: number; width: number } {
  return { center: (s.max + s.min) / 2, width: Math.max(1, s.max - s.min) };
}

/** Pixel spacings outside this range (mm per pixel) cannot belong to a real detector, so a calibration producing them is a mistake. */
export const MIN_SPACING_MM = 0.005;
export const MAX_SPACING_MM = 50;
export const isPlausibleSpacing = (mm: number): boolean => Number.isFinite(mm) && mm >= MIN_SPACING_MM && mm <= MAX_SPACING_MM;

/**
 * Real length over drawn length of an in-plane vector `d` on a calibrated image. The viewport keeps drawing in the
 * file's own pixel spacing, so the user's calibration is applied here: per image axis, as the two may differ.
 */
export function calibrationAlong(d: Vec3, rowCosines: Vec3, columnCosines: Vec3, xFactor: number, yFactor: number): number {
  const x = dot(d, rowCosines);
  const y = dot(d, columnCosines);
  const drawn = Math.hypot(x, y);
  return drawn ? Math.hypot(x * xFactor, y * yFactor) / drawn : 1;
}

/** Scale factor for pixel spacing so a measured length `measured` becomes the real length `real`. */
export function spacingScale(measured: number, real: number): number | null {
  return measured > 0 && real > 0 && Number.isFinite(real) && Number.isFinite(measured) ? real / measured : null;
}

export interface AxisScales {
  /** Scale for the column (x) pixel spacing. */
  kx: number;
  /** Scale for the row (y) pixel spacing. */
  ky: number;
}

/**
 * Two orthogonal reference segments with known real lengths determine separate x and y spacing
 * scales: R² = (kx·dx)² + (ky·dy)² for each segment, where dx/dy are the segment's components along
 * the image columns/rows. Falls back to one common scale when the system is ill-conditioned.
 */
export function solveAxisScales(world: readonly [Vec3, Vec3, Vec3, Vec3], real1: number, real2: number, rowCos: Vec3, colCos: Vec3): AxisScales | null {
  if (!(real1 > 0) || !(real2 > 0)) return null;
  const seg = (a: Vec3, b: Vec3) => {
    const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    return { dx: dot(d, rowCos), dy: dot(d, colCos), len: Math.hypot(d[0], d[1], d[2]) };
  };
  const s1 = seg(world[0], world[1]);
  const s2 = seg(world[2], world[3]);
  if (s1.len === 0 || s2.len === 0) return null;
  const a = s1.dx ** 2, b = s1.dy ** 2, c = s2.dx ** 2, d = s2.dy ** 2;
  const det = a * d - b * c;
  const common = (real1 / s1.len + real2 / s2.len) / 2;
  if (Math.abs(det) > 1e-6 * (a + b) * (c + d)) {
    const kx2 = (real1 ** 2 * d - b * real2 ** 2) / det;
    const ky2 = (a * real2 ** 2 - c * real1 ** 2) / det;
    if (kx2 > 0 && ky2 > 0) return { kx: Math.sqrt(kx2), ky: Math.sqrt(ky2) };
  }
  return { kx: common, ky: common };
}

/** Cardiothoracic ratio from the heart width and the inner thoracic width. */
export function cardiothoracicRatio(heart: number, thorax: number): number | null {
  return heart > 0 && thorax > 0 ? heart / thorax : null;
}
