import type { TranslationKey } from '../../core/i18n/en';

/** A 3D look (colour and opacity curves, lighting) the volume viewport can apply by name. */
export interface VrPreset {
  /** Name of one of Cornerstone's built-in presets. */
  id: string;
  labelKey: TranslationKey;
  /** Modalities it is offered for. */
  modalities: string[];
  /**
   * For presets whose curves are written in raw voxel values that depend on the scanner (MR, PET): the value on the
   * curve that the series' bright end is mapped to. Unset for CT, whose Hounsfield units mean the same everywhere.
   */
  scaleTo?: number;
}

const CT = ['CT'];
const FUNCTIONAL = ['MR', 'PT', 'NM'];

export const VR_PRESETS: readonly VrPreset[] = [
  { id: 'CT-Bone', labelKey: 'mpr.vrBone', modalities: CT },
  { id: 'CT-Lung', labelKey: 'mpr.vrLung', modalities: CT },
  { id: 'CT-Soft-Tissue', labelKey: 'mpr.vrSoft', modalities: CT },
  { id: 'CT-Chest-Vessels', labelKey: 'mpr.vrVessels', modalities: CT },
  { id: 'CT-Chest-Contrast-Enhanced', labelKey: 'mpr.vrChestContrast', modalities: CT },
  { id: 'CT-Pulmonary-Arteries', labelKey: 'mpr.vrPulmonary', modalities: CT },
  { id: 'CT-Cardiac', labelKey: 'mpr.vrCardiac', modalities: CT },
  { id: 'CT-Cardiac2', labelKey: 'mpr.vrCardiac2', modalities: CT },
  { id: 'CT-Cardiac3', labelKey: 'mpr.vrCardiac3', modalities: CT },
  { id: 'CT-Coronary-Arteries', labelKey: 'mpr.vrCoronary', modalities: CT },
  { id: 'CT-Coronary-Arteries-2', labelKey: 'mpr.vrCoronary2', modalities: CT },
  { id: 'CT-Coronary-Arteries-3', labelKey: 'mpr.vrCoronary3', modalities: CT },
  { id: 'CT-AAA', labelKey: 'mpr.vrAaa', modalities: CT },
  { id: 'CT-AAA2', labelKey: 'mpr.vrAaa2', modalities: CT },
  { id: 'CT-Liver-Vasculature', labelKey: 'mpr.vrLiver', modalities: CT },
  { id: 'CT-Muscle', labelKey: 'mpr.vrMuscle', modalities: CT },
  { id: 'CT-Fat', labelKey: 'mpr.vrFat', modalities: CT },
  { id: 'CT-Air', labelKey: 'mpr.vrAir', modalities: CT },
  { id: 'CT-MIP', labelKey: 'mpr.vrMip', modalities: CT },
  { id: 'MR-Default', labelKey: 'mpr.vrDefault', modalities: FUNCTIONAL, scaleTo: 1024 },
  { id: 'MR-T2-Brain', labelKey: 'mpr.vrT2Brain', modalities: FUNCTIONAL, scaleTo: 641 },
  { id: 'MR-Angio', labelKey: 'mpr.vrAngio', modalities: FUNCTIONAL, scaleTo: 200.873 },
  { id: 'MR-MIP', labelKey: 'mpr.vrMip', modalities: FUNCTIONAL, scaleTo: 416.637 },
];

/** The preset a series opens with. */
export const defaultPresetFor = (modality: string): string => (modality.toUpperCase() === 'CT' ? 'CT-Bone' : 'MR-Default');

/** The presets offered for a modality, in menu order. */
export const presetsFor = (modality: string): VrPreset[] => VR_PRESETS.filter((p) => p.modalities.includes(modality.toUpperCase()));

/** The part of a preset Cornerstone reads as text: a count, then numbers. */
export interface PresetText {
  scalarOpacity: string;
  colorTransfer: string;
  gradientOpacity: string;
}

/** Share of the voxels (of those sampled) below the bright end that a series is scaled to. */
export const BRIGHT_PERCENTILE = 0.995;
/** The most voxels looked at to find the bright end; a volume is read with a stride so a huge one costs the same. */
const MAX_SAMPLES = 400_000;

/**
 * The value below which `BRIGHT_PERCENTILE` of the (positive) voxels lie: the bright end of the anatomy, ignoring the
 * few hottest voxels (vessels, noise, vendor artefacts). `null` when there is nothing to measure (blank or flat data).
 */
export function brightEnd(values: ArrayLike<number>, percentile = BRIGHT_PERCENTILE): number | null {
  const n = values.length;
  if (!n || !(percentile > 0 && percentile < 1)) return null;
  const stride = Math.max(1, Math.ceil(n / MAX_SAMPLES));
  const sample: number[] = [];
  for (let i = 0; i < n; i += stride) {
    const v = values[i];
    if (Number.isFinite(v) && v > 0) sample.push(v); // the background (zero and below) is not part of the anatomy
  }
  if (sample.length < 16) return null;
  sample.sort((a, b) => a - b);
  const top = sample[Math.min(sample.length - 1, Math.floor(sample.length * percentile))];
  return top > 0 ? top : null;
}

/** Widest factor a preset may be stretched or squeezed by: beyond it the data is not what the preset was drawn for. */
const MAX_FACTOR = 1e4;

/** Scales every `stride`-th number (starting with the first) of a list written as a count followed by `stride`-sized points. */
function scaleList(text: string, factor: number, stride: number): string | null {
  const parts = text.trim().split(/\s+/);
  const count = Number(parts[0]);
  const nums = parts.slice(1).map(Number);
  if (!Number.isInteger(count) || count !== nums.length || count % stride !== 0 || nums.some((v) => !Number.isFinite(v))) return null;
  return [parts[0], ...nums.map((v, i) => (i % stride === 0 ? String(+(v * factor).toPrecision(9)) : parts[i + 1]))].join(' ');
}

/**
 * The preset with its curves stretched so that `reference` (a value on the preset's curve) lands on `target` (the bright
 * end of the actual series). Values are multiplied, so zero stays where it is. Returns the preset unchanged if it
 * cannot be scaled safely (bad numbers, or a factor that makes no sense).
 */
export function scalePreset<T extends PresetText>(preset: T, reference: number, target: number): T {
  if (!(reference > 0) || !(target > 0) || !Number.isFinite(reference) || !Number.isFinite(target)) return preset;
  const factor = target / reference;
  if (factor > MAX_FACTOR || factor < 1 / MAX_FACTOR) return preset;
  const scalar = scaleList(preset.scalarOpacity, factor, 2); // value, opacity, value, opacity...
  const colour = scaleList(preset.colorTransfer, factor, 4); // value, r, g, b, ...
  const gradient = scaleList(preset.gradientOpacity, factor, 2); // magnitude, opacity, ...
  if (!scalar || !colour || !gradient) return preset;
  return { ...preset, scalarOpacity: scalar, colorTransfer: colour, gradientOpacity: gradient };
}
