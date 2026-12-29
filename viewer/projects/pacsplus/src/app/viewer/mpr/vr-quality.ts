/** How finely the 3D view samples the volume: finer is sharper and costs more graphics work. */
export type VrQuality = 'standard' | 'high' | 'ultra';

export const VR_QUALITIES: readonly VrQuality[] = ['standard', 'high', 'ultra'];
export const DEFAULT_VR_QUALITY: VrQuality = 'ultra';

/** Sampling step relative to Cornerstone's default (1 = half a voxel on average). */
const STEP: Record<VrQuality, number> = { standard: 1, high: 0.5, ultra: 0.25 };

/** Cornerstone stops a ray after this many samples (createVolumeMapper); a finer step on a big volume would cut the far side off. */
export const MAX_SAMPLES_PER_RAY = 4000;

export function isVrQuality(value: unknown): value is VrQuality {
  return typeof value === 'string' && (VR_QUALITIES as readonly string[]).includes(value);
}

/**
 * The sampling multiplier to give the 3D viewport for a quality level. Cornerstone's step is the mean voxel spacing
 * divided by two, times this multiplier; the multiplier is raised if needed so that a ray across the whole volume
 * still fits in the sample budget. Falls back to the plain level when the volume's size is not known.
 */
export function sampleMultiplier(quality: VrQuality, spacing: ArrayLike<number> | null | undefined, diagonalMm: number): number {
  const wanted = STEP[quality];
  if (!spacing || spacing.length < 3 || !(diagonalMm > 0)) return wanted;
  const base = (spacing[0] + spacing[1] + spacing[2]) / 6;
  if (!(base > 0) || !Number.isFinite(base)) return wanted;
  const finest = (diagonalMm / ((MAX_SAMPLES_PER_RAY - 1) * base)) * 1.02; // 2 % margin
  return Math.max(wanted, finest);
}
