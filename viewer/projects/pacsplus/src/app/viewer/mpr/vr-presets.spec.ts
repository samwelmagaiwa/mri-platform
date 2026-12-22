import { CONSTANTS } from '@cornerstonejs/core';
import { VR_PRESETS, brightEnd, defaultPresetFor, presetsFor, scalePreset } from './vr-presets';

const PRESET = { name: 'X', scalarOpacity: '6 0 0 100 0.5 200 1', colorTransfer: '8 0 0 0 0 200 1 1 1', gradientOpacity: '4 0 1 255 1', shade: '1' };

describe('3D presets', () => {
  it('only offers presets Cornerstone has', () => {
    const known = new Set(CONSTANTS.VIEWPORT_PRESETS.map((p) => p.name));
    for (const p of VR_PRESETS) expect(known.has(p.id)).withContext(p.id).toBeTrue();
  });

  it('lists each preset once, with a label and a modality', () => {
    expect(new Set(VR_PRESETS.map((p) => p.id)).size).toBe(VR_PRESETS.length);
    for (const p of VR_PRESETS) {
      expect(p.labelKey).toBeTruthy();
      expect(p.modalities.length).toBeGreaterThan(0);
    }
  });

  it('scales only the presets whose values depend on the scanner (not CT)', () => {
    for (const p of VR_PRESETS) {
      if (p.modalities.includes('CT')) expect(p.scaleTo).withContext(p.id).toBeUndefined();
      else expect(p.scaleTo).withContext(p.id).toBeGreaterThan(0);
    }
  });

  it('opens a series with a preset that is offered for its modality', () => {
    for (const m of ['CT', 'MR', 'PT', 'NM']) expect(presetsFor(m).map((p) => p.id)).toContain(defaultPresetFor(m));
    expect(defaultPresetFor('ct')).toBe('CT-Bone');
    expect(presetsFor('ct').length).toBeGreaterThan(5);
  });

  it('offers no CT preset for MR and no MR preset for CT', () => {
    expect(presetsFor('MR').every((p) => p.id.startsWith('MR-'))).toBeTrue();
    expect(presetsFor('CT').every((p) => p.id.startsWith('CT-'))).toBeTrue();
    expect(presetsFor('US')).toEqual([]);
  });

  describe('brightEnd', () => {
    it('finds the bright end of the anatomy and ignores the hottest voxels and the background', () => {
      const v = new Float32Array(10000);
      for (let i = 0; i < 6000; i++) v[i] = 0; // background
      for (let i = 6000; i < 9990; i++) v[i] = 100 + (i % 100); // anatomy 100..199
      for (let i = 9990; i < 10000; i++) v[i] = 90000; // a few hot voxels
      const top = brightEnd(v) as number;
      expect(top).toBeGreaterThanOrEqual(190);
      expect(top).toBeLessThanOrEqual(199);
    });
    it('is null for blank, flat-negative or non-numeric data', () => {
      expect(brightEnd(new Float32Array(1000))).toBeNull();
      expect(brightEnd(new Float32Array(1000).fill(-5))).toBeNull();
      expect(brightEnd(new Float32Array(1000).fill(NaN))).toBeNull();
      expect(brightEnd([])).toBeNull();
      expect(brightEnd([1, 2, 3])).toBeNull(); // too few to say anything
    });
    it('rejects a percentile outside (0, 1)', () => {
      const v = new Float32Array(1000).fill(5);
      for (const p of [0, 1, -1, 2, NaN]) expect(brightEnd(v, p)).withContext(String(p)).toBeNull();
    });
    it('reads a very large volume with a stride, in bounded time', () => {
      const big = new Uint16Array(8_000_000).fill(300);
      const t = performance.now();
      expect(brightEnd(big)).toBe(300);
      expect(performance.now() - t).toBeLessThan(1500);
    });
  });

  describe('scalePreset', () => {
    it('moves the reference value onto the target and keeps zero and the other numbers', () => {
      const s = scalePreset(PRESET, 200, 400);
      expect(s.scalarOpacity).toBe('6 0 0 200 0.5 400 1');
      expect(s.colorTransfer).toBe('8 0 0 0 0 400 1 1 1');
      expect(s.gradientOpacity).toBe('4 0 1 510 1');
      expect(s.shade).toBe('1');
      expect(s.name).toBe('X');
    });
    it('does not touch the preset it is given', () => {
      const before = JSON.stringify(PRESET);
      scalePreset(PRESET, 200, 400);
      expect(JSON.stringify(PRESET)).toBe(before);
    });
    it('is the identity for a factor of one', () => {
      expect(scalePreset(PRESET, 200, 200)).toEqual(PRESET);
    });
    it('keeps the points in ascending order', () => {
      const nums = scalePreset(PRESET, 200, 37).colorTransfer.split(' ').slice(1).map(Number);
      const xs = nums.filter((_, i) => i % 4 === 0);
      expect(xs).toEqual([...xs].sort((a, b) => a - b));
    });
    it('returns the preset unchanged for a reference or target that makes no sense', () => {
      for (const [r, t] of [[0, 5], [5, 0], [-1, 5], [5, -1], [NaN, 5], [5, NaN], [Infinity, 5], [5, Infinity], [1, 1e9], [1e9, 1]]) {
        expect(scalePreset(PRESET, r, t)).withContext(`${r} -> ${t}`).toBe(PRESET);
      }
    });
    it('returns the preset unchanged when its text is malformed', () => {
      for (const bad of ['', 'x', '4 1 2', '2 a b', '3 1 2 3']) {
        const p = { ...PRESET, scalarOpacity: bad };
        expect(scalePreset(p, 200, 400)).withContext(bad).toBe(p);
      }
    });
    it('scales every MR preset of Cornerstone into well-formed text', () => {
      for (const def of VR_PRESETS.filter((p) => p.scaleTo)) {
        const base = CONSTANTS.VIEWPORT_PRESETS.find((p) => p.name === def.id)!;
        const s = scalePreset(base, def.scaleTo!, 600);
        expect(s).withContext(def.id).not.toBe(base);
        for (const key of ['scalarOpacity', 'colorTransfer', 'gradientOpacity'] as const) {
          const parts = s[key].split(' ');
          expect(Number(parts[0])).toBe(parts.length - 1);
          expect(parts.every((x) => Number.isFinite(Number(x)))).withContext(`${def.id} ${key}`).toBeTrue();
        }
      }
    });
  });
});
