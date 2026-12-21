import type { TranslationKey } from '../../core/i18n/en';
import { Translate, translateEn } from '../../core/i18n/translate';
import { ViewSeries } from '../exam.model';
import { MAX_VOLUME_BYTES, checkMpr } from './mpr-eligibility';

/**
 * Functional-over-anatomical image fusion (PET/CT, SPECT/CT, PET/MR): the functional series is drawn in colour,
 * semi-transparent, over the anatomical one in the same three reformatted planes.
 *
 * Everything here is pure (no Cornerstone, no DOM) so the pairing rules and the limits are unit-tested; the
 * controller applies them to the viewports.
 */

const ANATOMICAL = ['CT', 'MR'];
const FUNCTIONAL = ['PT', 'NM'];

/** Both volumes are held together in the browser, so they share the single-volume budget. */
export const MAX_FUSION_BYTES = MAX_VOLUME_BYTES;
/** Above this combined size the reader is asked before the volumes are built (as for a single volume). */
export const FUSION_CONFIRM_MB = 600;
const BYTES_PER_VOXEL = 4;

export const isAnatomical = (modality: string): boolean => ANATOMICAL.includes(modality.toUpperCase());
export const isFunctional = (modality: string): boolean => FUNCTIONAL.includes(modality.toUpperCase());

export interface FusionPair {
  /** The anatomical series (CT / MR) the planes are built on. */
  base: ViewSeries;
  /** The functional series (PET / NM) drawn over it. */
  overlay: ViewSeries;
}

export interface FusionCheck {
  ok: boolean;
  /** Why the two series cannot be fused, or a caution when they can. */
  message: string;
  /** Memory both volumes need together (MB). */
  sizeMb: number;
}

const hasImages = (s: ViewSeries): boolean => s.images.length > 0;
const sameFrame = (a: ViewSeries, b: ViewSeries): boolean => !!a.frameOfReferenceUid && a.frameOfReferenceUid === b.frameOfReferenceUid;

/** The series with the most images, keeping the study order on ties. */
function largest(list: ViewSeries[]): ViewSeries | undefined {
  return list.reduce<ViewSeries | undefined>((best, s) => (!best || s.images.length > best.images.length ? s : best), undefined);
}

/** PET series that are not attenuation-uncorrected come first; within a group the biggest volume. */
function bestOverlay(list: ViewSeries[]): ViewSeries | undefined {
  return largest(list.filter((s) => !/uncorrected|non[- ]?ac|\bnac\b/i.test(s.description))) ?? largest(list);
}

/**
 * The functional series that can be fused onto `base` (same modality family rules as {@link pairFusion}), best first:
 * only series that share the base's FrameOfReferenceUID, because without it the two volumes have no known spatial
 * relationship and a fusion would silently misregister.
 */
export function overlayCandidates(base: ViewSeries | null | undefined, all: readonly ViewSeries[]): ViewSeries[] {
  if (!base || !isAnatomical(base.modality) || !hasImages(base)) return [];
  const list = all.filter((s) => s.key !== base.key && hasImages(s) && isFunctional(s.modality) && sameFrame(base, s));
  const best = bestOverlay(list);
  return best ? [best, ...list.filter((s) => s !== best)] : [];
}

/** The anatomical series a functional series can be fused onto: the biggest one in the same frame of reference. */
export function baseFor(overlay: ViewSeries | null | undefined, all: readonly ViewSeries[]): ViewSeries | null {
  if (!overlay || !isFunctional(overlay.modality)) return null;
  return largest(all.filter((s) => s.key !== overlay.key && hasImages(s) && isAnatomical(s.modality) && sameFrame(overlay, s))) ?? null;
}

/**
 * Pairs the series of one exam for fusion: the biggest CT/MR with the best PET/NM sharing its frame of reference.
 * `null` when the exam has no such pair (e.g. a PET/CT whose two series carry different FrameOfReferenceUIDs).
 */
export function pairFusion(all: readonly ViewSeries[], preferred?: ViewSeries | null): FusionPair | null {
  if (preferred && isAnatomical(preferred.modality)) {
    const overlay = overlayCandidates(preferred, all)[0];
    return overlay ? { base: preferred, overlay } : null;
  }
  if (preferred && isFunctional(preferred.modality)) {
    const base = baseFor(preferred, all);
    return base ? { base, overlay: preferred } : null;
  }
  // Try the biggest anatomical series first, then the others: the first one that has a partner wins.
  const bases = all.filter((s) => hasImages(s) && isAnatomical(s.modality)).sort((a, b) => b.images.length - a.images.length);
  for (const base of bases) {
    const overlay = overlayCandidates(base, all)[0];
    if (overlay) return { base, overlay };
  }
  return null;
}

const volumeBytes = (s: ViewSeries): number => s.images.length * s.rows * s.columns * BYTES_PER_VOXEL;

/** Can these two series be fused? Each must be reformattable, they must share a frame of reference and fit in memory together. */
export function checkFusion(base: ViewSeries | null | undefined, overlay: ViewSeries | null | undefined, t: Translate = translateEn): FusionCheck {
  const none = (message: string, sizeMb = 0): FusionCheck => ({ ok: false, message, sizeMb });
  if (!base || !overlay) return none(t('fusion.pick'));
  if (!isAnatomical(base.modality)) return none(t('fusion.needBase'));
  if (!isFunctional(overlay.modality)) return none(t('fusion.needOverlay'));
  if (!base.frameOfReferenceUid || !overlay.frameOfReferenceUid) return none(t('fusion.noFrame'));
  if (base.frameOfReferenceUid !== overlay.frameOfReferenceUid) return none(t('fusion.diffFrame'));
  const total = volumeBytes(base) + volumeBytes(overlay);
  const sizeMb = Math.round(total / 1_000_000);
  const b = checkMpr(base, t);
  if (!b.ok) return none(t('fusion.seriesBad', { modality: base.modality, reason: b.message }), sizeMb);
  const o = checkMpr(overlay, t);
  if (!o.ok) return none(t('fusion.seriesBad', { modality: overlay.modality, reason: o.message }), sizeMb);
  if (total > MAX_FUSION_BYTES) return none(t('fusion.tooLarge', { mb: sizeMb }), sizeMb);
  return { ok: true, message: [b.message, o.message].filter(Boolean).join(' '), sizeMb };
}

// ── Colour maps ────────────────────────────────────────────────────────────

export interface FusionColormap {
  id: string;
  labelKey: TranslationKey;
  /** Name of the colour map in Cornerstone / VTK. */
  name: string;
}

/** The overlay colour maps on offer; the first is the default. `name` is a VTK preset name. */
export const FUSION_COLORMAPS: readonly FusionColormap[] = [
  { id: 'hot', labelKey: 'fusion.cmHot', name: 'Black-Body Radiation' },
  { id: 'hot-iron', labelKey: 'fusion.cmHotIron', name: 'heated_object' },
  { id: 'inferno', labelKey: 'fusion.cmInferno', name: 'Inferno (matplotlib)' },
  { id: 'rainbow', labelKey: 'fusion.cmRainbow', name: 'jet' },
  { id: 'viridis', labelKey: 'fusion.cmViridis', name: 'Viridis (matplotlib)' },
  { id: 'gray', labelKey: 'fusion.cmGray', name: 'Grayscale' },
  { id: 'gray-inv', labelKey: 'fusion.cmGrayInv', name: 'Inverted-Grayscale' },
];

export const DEFAULT_FUSION_COLORMAP = FUSION_COLORMAPS[0].id;
export const DEFAULT_FUSION_OPACITY = 0.5;

export function colormapName(id: string): string {
  return (FUSION_COLORMAPS.find((c) => c.id === id) ?? FUSION_COLORMAPS[0]).name;
}

/** Opacity slider value → a usable overall opacity (0…1). */
export function clampOpacity(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_FUSION_OPACITY;
  return Math.min(1, Math.max(0, v));
}

// ── Overlay window / level ─────────────────────────────────────────────────

export interface Range { lower: number; upper: number }

/**
 * A starting window for the functional volume from its voxel values: from the lowest value (never below 0, so
 * background stays dark) to a high percentile, so one very hot structure (bladder, injection site) does not
 * squash everything else. Samples at most `maxSamples` values, so it stays cheap on a whole-body volume.
 * Returns `null` when there is nothing to window (no finite values, or a flat volume).
 */
export function suggestOverlayRange(values: ArrayLike<number>, percentile = 99.5, maxSamples = 200_000): Range | null {
  const n = values.length;
  if (!n) return null;
  const step = Math.max(1, Math.floor(n / maxSamples));
  const sample: number[] = [];
  for (let i = 0; i < n; i += step) {
    const v = values[i];
    if (Number.isFinite(v)) sample.push(v);
  }
  if (!sample.length) return null;
  sample.sort((a, b) => a - b);
  const p = Math.min(1, Math.max(0, percentile / 100));
  const upper = sample[Math.min(sample.length - 1, Math.floor(p * (sample.length - 1)))];
  const lower = Math.max(0, sample[0]);
  return upper > lower ? { lower, upper } : null;
}

/** Lowest and highest finite value, or `null` when there is none. */
export function valueRange(values: ArrayLike<number>): Range | null {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? { lower: lo, upper: hi } : null;
}

export const rangeToWindow = (r: Range): { center: number; width: number } => ({ center: (r.lower + r.upper) / 2, width: r.upper - r.lower });

/** A window from a centre and width; the width never collapses to zero. */
export function windowToRange(center: number, width: number, minWidth = 1e-6): Range {
  const w = Number.isFinite(width) ? Math.max(minWidth, width) : minWidth;
  const c = Number.isFinite(center) ? center : 0;
  return { lower: c - w / 2, upper: c + w / 2 };
}

/**
 * Shape of the overlay's opacity curve (Cornerstone multiplies it by the overall opacity): fully transparent at the
 * bottom of the window, reaching 1 over its lowest tenth, so uptake-free background lets the anatomy show through
 * at any position of the opacity slider.
 */
export function overlayOpacityMapping(range: Range): { value: number; opacity: number }[] {
  const ramp = range.lower + (range.upper - range.lower) * 0.1;
  return [
    { value: range.lower, opacity: 0 },
    { value: ramp, opacity: 1 },
    { value: range.upper, opacity: 1 },
  ];
}
