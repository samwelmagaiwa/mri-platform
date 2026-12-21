import { Translate, translateEn } from '../../core/i18n/translate';
import { ViewSeries } from '../exam.model';

/** Largest volume the viewer builds in the browser (Cornerstone keeps voxels as 32-bit floats). */
export const MAX_VOLUME_BYTES = 1_200_000_000;
export const MIN_SLICES = 8;
const MAX_SPACING_JITTER = 0.1;
const BYTES_PER_VOXEL = 4;

export interface MprCheck {
  ok: boolean;
  /** Why the series cannot be reformatted, or a caution when it can. */
  message: string;
  slices: number;
  sizeMb: number;
  /** Mean spacing between slices (mm). */
  spacing: number;
}

const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Can this series be reformatted into a volume? Needs a CT/MR stack of single-frame slices with a position and the
 * same orientation, no overlapping or duplicated positions, and a size the browser can hold.
 */
export function checkMpr(series: ViewSeries | null | undefined, t: Translate = translateEn): MprCheck {
  const none = (message: string, slices = 0, sizeMb = 0, spacing = 0): MprCheck => ({ ok: false, message, slices, sizeMb, spacing });
  if (!series) return none(t('mpr.selectSeries'));
  if (!['CT', 'MR', 'PT', 'NM'].includes(series.modality)) return none(t('mpr.modalities'));
  const n = series.images.length;
  if (n < MIN_SLICES) return none(t('mpr.tooFew', { n }), n);
  if (series.images.some((i) => i.frames !== 1)) return none(t('mpr.multiFrame'), n);
  const iop = series.orientation;
  if (!iop || iop.length !== 6 || !iop.every(Number.isFinite)) return none(t('mpr.noOrientation'), n);
  if (!series.rows || !series.columns) return none(t('mpr.noSize'), n);
  const sizeMb = Math.round((n * series.rows * series.columns * BYTES_PER_VOXEL) / 1_000_000);
  if (n * series.rows * series.columns * BYTES_PER_VOXEL > MAX_VOLUME_BYTES) return none(t('mpr.tooLarge', { mb: sizeMb }), n, sizeMb);

  const normal = [iop[1] * iop[5] - iop[2] * iop[4], iop[2] * iop[3] - iop[0] * iop[5], iop[0] * iop[4] - iop[1] * iop[3]];
  const dist: number[] = [];
  for (const img of series.images) {
    const p = img.position;
    if (!p || p.length !== 3 || !p.every(Number.isFinite)) return none(t('mpr.noPosition'), n, sizeMb);
    dist.push(dot(p, normal));
  }
  dist.sort((a, b) => a - b);
  const gaps = dist.slice(1).map((d, i) => d - dist[i]);
  const spacing = (dist[dist.length - 1] - dist[0]) / (n - 1);
  if (!(spacing > 0.01) || gaps.some((g) => g < 0.01)) return none(t('mpr.duplicated'), n, sizeMb, spacing);
  const uneven = gaps.some((g) => Math.abs(g - spacing) / spacing > MAX_SPACING_JITTER);
  return {
    ok: true, slices: n, sizeMb, spacing,
    message: uneven ? t('mpr.uneven') : '',
  };
}
