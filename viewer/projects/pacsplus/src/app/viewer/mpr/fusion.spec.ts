import { ViewImage, ViewSeries } from '../exam.model';
import {
  FUSION_COLORMAPS, MAX_FUSION_BYTES, baseFor, checkFusion, clampOpacity, colormapName, overlayCandidates, overlayOpacityMapping, pairFusion,
  rangeToWindow, suggestOverlayRange, valueRange, windowToRange,
} from './fusion';

function series(modality: string, description: string, over: Partial<ViewSeries> = {}, count = 20): ViewSeries {
  const images: ViewImage[] = Array.from({ length: count }, (_, i) => ({
    imageId: `${description}:${i}`, sopUid: `1.${i}`, instanceNumber: i + 1, position: [0, 0, i * 2], sliceLocation: i * 2, sliceThickness: 2, frames: 1,
  }));
  return {
    key: `e/${description}`, examKey: 'e', seriesUid: description, number: 1, modality, description, images, frameOfReferenceUid: '1.2.3',
    orientation: [1, 0, 0, 0, 1, 0], rows: 64, columns: 64, pixelSpacing: [1, 1], ...over,
  };
}

describe('pairFusion', () => {
  const ct = series('CT', 'CT 3mm', {}, 100);
  const scout = series('CT', 'Scout', {}, 2);
  const ac = series('PT', 'AC PET', {}, 80);
  const nac = series('PT', 'Uncorrected PET', {}, 90);
  const other = series('PT', 'AC PET other frame', { frameOfReferenceUid: '9.9' }, 120);

  it('pairs the biggest CT with the attenuation-corrected PET of the same frame of reference', () => {
    const p = pairFusion([scout, ct, nac, ac]);
    expect(p?.base.description).toBe('CT 3mm');
    expect(p?.overlay.description).toBe('AC PET');
  });

  it('falls back to the uncorrected PET when it is the only one', () => {
    expect(pairFusion([ct, nac])?.overlay.description).toBe('Uncorrected PET');
  });

  it('never pairs series from different frames of reference', () => {
    expect(pairFusion([ct, other])).toBeNull();
    expect(overlayCandidates(ct, [ct, other])).toEqual([]);
  });

  it('never pairs series that do not say their frame of reference', () => {
    const noFor = series('CT', 'CT', { frameOfReferenceUid: '' }, 100);
    const noForPet = series('PT', 'PET', { frameOfReferenceUid: '' }, 80);
    expect(pairFusion([noFor, noForPet])).toBeNull();
  });

  it('skips series without images and exams without a PET or a CT', () => {
    expect(pairFusion([ct, series('PT', 'empty', {}, 0)])).toBeNull();
    expect(pairFusion([ct])).toBeNull();
    expect(pairFusion([ac])).toBeNull();
    expect(pairFusion([])).toBeNull();
  });

  it('honours the series the reader is on', () => {
    expect(pairFusion([ct, scout, ac], ac)?.base.description).toBe('CT 3mm');
    expect(pairFusion([ct, ac, nac], ct)?.overlay.description).toBe('AC PET');
    expect(pairFusion([ct, ac], series('CR', 'x', {}, 1))?.base.description).toBe('CT 3mm'); // not a fusable modality: search the exam
  });

  it('puts the best PET first among several candidates and works for MR + PET and CT + SPECT', () => {
    expect(overlayCandidates(ct, [ct, nac, ac]).map((s) => s.description)).toEqual(['AC PET', 'Uncorrected PET']);
    expect(pairFusion([series('MR', 'T1', {}, 60), ac])?.base.modality).toBe('MR');
    expect(pairFusion([ct, series('NM', 'SPECT', {}, 40)])?.overlay.modality).toBe('NM');
  });

  it('finds the base of a PET and refuses a non-functional series', () => {
    expect(baseFor(ac, [ct, scout, ac])?.description).toBe('CT 3mm');
    expect(baseFor(ct, [ct, ac])).toBeNull();
    expect(baseFor(ac, [ac, series('CT', 'CT', { frameOfReferenceUid: '7' }, 50)])).toBeNull();
    expect(baseFor(null, [ct])).toBeNull();
  });
});

describe('checkFusion', () => {
  const ct = () => series('CT', 'CT', {}, 100);
  const pet = () => series('PT', 'PET', {}, 40);

  it('accepts a CT and a PET of the same frame of reference', () => {
    const r = checkFusion(ct(), pet());
    expect(r.ok).toBeTrue();
    expect(r.message).toBe('');
    expect(r.sizeMb).toBe(Math.round(((100 + 40) * 64 * 64 * 4) / 1_000_000));
  });

  it('refuses a missing or wrongly ordered pair', () => {
    expect(checkFusion(null, pet()).ok).toBeFalse();
    expect(checkFusion(ct(), null).ok).toBeFalse();
    expect(checkFusion(pet(), ct()).ok).toBeFalse();
    expect(checkFusion(ct(), series('MR', 'T1')).ok).toBeFalse();
  });

  it('refuses different or unknown frames of reference, saying why', () => {
    expect(checkFusion(ct(), series('PT', 'PET', { frameOfReferenceUid: '4.5' })).message).toContain('different frames of reference');
    expect(checkFusion(ct(), series('PT', 'PET', { frameOfReferenceUid: '' })).message).toContain('frame of reference');
    expect(checkFusion(series('CT', 'CT', { frameOfReferenceUid: '' }), pet()).ok).toBeFalse();
  });

  it('refuses a series that cannot be reformatted by itself', () => {
    const noOrientation = series('PT', 'PET', { orientation: null });
    const r = checkFusion(ct(), noOrientation);
    expect(r.ok).toBeFalse();
    expect(r.message).toContain('PT series cannot be fused');
    expect(r.message).toContain('orientation');
    expect(checkFusion(series('CT', 'CT', {}, 5), pet()).message).toContain('too few');
  });

  it('refuses two volumes that do not fit in memory together, though each fits alone', () => {
    const big = series('CT', 'CT', { rows: 512, columns: 512 }, 449); // ≈ 470 MB alone: fine
    const petBig = series('PT', 'PET', { rows: 512, columns: 512 }, 749); // ≈ 786 MB alone: fine
    expect(checkFusion(big, series('PT', 'PET', {}, 40)).ok).toBeTrue();
    const r = checkFusion(big, petBig);
    expect(r.ok).toBeFalse();
    expect(r.message).toContain('too large');
    expect(r.sizeMb * 1_000_000).toBeGreaterThan(MAX_FUSION_BYTES);
  });

  it('passes on an uneven-spacing caution', () => {
    const uneven = series('PT', 'PET');
    uneven.images[10].position = [0, 0, 21.5];
    const r = checkFusion(ct(), uneven);
    expect(r.ok).toBeTrue();
    expect(r.message).toContain('uneven');
  });
});

describe('overlay colour maps and opacity', () => {
  it('has unique ids, a default first, and a VTK name for each', () => {
    expect(new Set(FUSION_COLORMAPS.map((c) => c.id)).size).toBe(FUSION_COLORMAPS.length);
    expect(FUSION_COLORMAPS[0].id).toBe('hot');
    expect(FUSION_COLORMAPS.every((c) => c.name.length > 0)).toBeTrue();
    expect(FUSION_COLORMAPS.some((c) => c.id === 'gray')).toBeTrue();
  });

  it('maps an unknown colour map id to the default instead of an invalid name', () => {
    expect(colormapName('gray')).toBe('Grayscale');
    expect(colormapName('nope')).toBe(FUSION_COLORMAPS[0].name);
  });

  it('clamps opacity into 0…1 and ignores non-numbers', () => {
    expect(clampOpacity(-1)).toBe(0);
    expect(clampOpacity(2)).toBe(1);
    expect(clampOpacity(0.3)).toBe(0.3);
    expect(clampOpacity(Number.NaN)).toBe(0.5);
  });

  it('makes the bottom of the window transparent', () => {
    const m = overlayOpacityMapping({ lower: 0, upper: 10 });
    expect(m[0]).toEqual({ value: 0, opacity: 0 });
    expect(m[m.length - 1]).toEqual({ value: 10, opacity: 1 });
    expect(m.map((p) => p.value)).toEqual([...m.map((p) => p.value)].sort((a, b) => a - b));
  });
});

describe('overlay window', () => {
  it('suggests 0 … a high percentile so one hot structure does not squash the rest', () => {
    const values = new Float32Array(10_000).fill(1);
    for (let i = 0; i < 20; i++) values[i] = 1000; // 0.2 % very hot
    for (let i = 20; i < 5000; i++) values[i] = 1 + (i % 50);
    const r = suggestOverlayRange(values);
    expect(r?.lower).toBe(1);
    expect(r!.upper).toBeLessThan(100);
    expect(r!.upper).toBeGreaterThan(10);
  });

  it('never starts below zero (background stays dark), samples big volumes and rejects flat or empty ones', () => {
    const v = Float32Array.from({ length: 1_000_000 }, (_, i) => (i % 97) - 5);
    const r = suggestOverlayRange(v, 99.5, 10_000);
    expect(r?.lower).toBe(0);
    expect(r!.upper).toBeGreaterThan(80);
    expect(suggestOverlayRange(new Float32Array(100).fill(3))).toBeNull();
    expect(suggestOverlayRange([])).toBeNull();
    expect(suggestOverlayRange([Number.NaN, Number.NaN])).toBeNull();
  });

  it('measures the span of the values, ignoring NaN', () => {
    expect(valueRange([3, Number.NaN, -2, 9])).toEqual({ lower: -2, upper: 9 });
    expect(valueRange([])).toBeNull();
    expect(valueRange([Number.NaN])).toBeNull();
    expect(valueRange([1, Infinity])).toBeNull();
  });

  it('converts between range and centre / width without collapsing the width', () => {
    expect(rangeToWindow({ lower: 2, upper: 10 })).toEqual({ center: 6, width: 8 });
    expect(windowToRange(6, 8)).toEqual({ lower: 2, upper: 10 });
    const r = windowToRange(5, 0);
    expect(r.upper).toBeGreaterThan(r.lower);
    expect(windowToRange(Number.NaN, Number.NaN).lower).toBeLessThan(windowToRange(Number.NaN, Number.NaN).upper);
  });
});
