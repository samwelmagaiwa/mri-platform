/** Pure geometry helpers for slice synchronisation and orientation labels (unit tested). */

export type Vec3 = readonly [number, number, number] | number[];

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Unit slice normal from ImageOrientationPatient, or null when it is not a valid orientation. */
export function sliceNormal(iop: number[]): number[] | null {
  if (iop.length !== 6 || iop.some((v) => !Number.isFinite(v))) return null;
  const n = cross(iop.slice(0, 3), iop.slice(3, 6));
  const len = Math.hypot(n[0], n[1], n[2]);
  return len < 1e-6 ? null : n.map((v) => v / len);
}

/** Position of a point along the slice normal (mm). */
export function signedDistance(position: Vec3, normal: Vec3): number {
  return dot(position, normal);
}

/** Index in `distances` closest to `target`; -1 when empty. */
export function nearestIndex(distances: number[], target: number): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < distances.length; i++) {
    const d = Math.abs(distances[i] - target);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

/** Whether two series can be position-synchronised: same frame of reference and parallel planes. */
export function canPositionSync(forA: string, normalA: number[] | null, forB: string, normalB: number[] | null): boolean {
  if (!forA || forA !== forB || !normalA || !normalB) return false;
  return Math.abs(dot(normalA, normalB)) > 0.98;
}

/** Patient-direction label of a vector in LPS space, e.g. "A", "RP". Components under `threshold` are ignored. */
export function directionLabel(v: Vec3, threshold = 0.25): string {
  // In LPS, +x points to the patient's left, +y posterior, +z head.
  const comps = [
    { axis: 0, val: v[0], pos: 'L', neg: 'R' },
    { axis: 1, val: v[1], pos: 'P', neg: 'A' },
    { axis: 2, val: v[2], pos: 'H', neg: 'F' },
  ].filter((c) => Math.abs(c.val) >= threshold).sort((a, b) => Math.abs(b.val) - Math.abs(a.val));
  return comps.map((c) => (c.val > 0 ? c.pos : c.neg)).join('');
}

export interface OrientationLabels { top: string; bottom: string; left: string; right: string }

/**
 * Letters for the four image edges given the image orientation, the display rotation (degrees,
 * clockwise) and flips. Returns empty labels when the orientation is unknown.
 */
export function orientationLabels(iop: number[] | null, rotationDeg: number, flipH: boolean, flipV: boolean): OrientationLabels {
  const empty = { top: '', bottom: '', left: '', right: '' };
  if (!iop || iop.length !== 6) return empty;
  const r = iop.slice(0, 3);
  const c = iop.slice(3, 6);
  const th = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(th);
  const sin = Math.sin(th);
  // Screen vector s → image coordinates (inverse rotation), then → patient direction.
  const patient = (sx: number, sy: number): number[] => {
    const fx = flipH ? -sx : sx;
    const fy = flipV ? -sy : sy;
    const ix = cos * fx + sin * fy;
    const iy = -sin * fx + cos * fy;
    return [0, 1, 2].map((k) => ix * r[k] + iy * c[k]);
  };
  return { right: directionLabel(patient(1, 0)), left: directionLabel(patient(-1, 0)), bottom: directionLabel(patient(0, 1)), top: directionLabel(patient(0, -1)) };
}
