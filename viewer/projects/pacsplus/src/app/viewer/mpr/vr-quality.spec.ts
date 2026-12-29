import { DEFAULT_VR_QUALITY, MAX_SAMPLES_PER_RAY, VR_QUALITIES, isVrQuality, sampleMultiplier } from './vr-quality';

describe('3D quality', () => {
  it('knows its levels and defaults to the sharpest one', () => {
    expect(VR_QUALITIES).toEqual(['standard', 'high', 'ultra']);
    expect(DEFAULT_VR_QUALITY).toBe('ultra');
    expect(isVrQuality('ultra')).toBeTrue();
    for (const bad of ['', 'max', 'HIGH', null, undefined, 2, {}]) expect(isVrQuality(bad)).withContext(String(bad)).toBeFalse();
  });

  it('samples finer as the level goes up', () => {
    const spacing = [0.7, 0.7, 1.25];                 // a 200 mm diagonal fits every level in the sample budget
    const std = sampleMultiplier('standard', spacing, 200);
    const high = sampleMultiplier('high', spacing, 200);
    const ultra = sampleMultiplier('ultra', spacing, 200);
    expect(std).toBe(1);
    expect(high).toBe(0.5);
    expect(ultra).toBe(0.25);
  });

  it('never lets a ray run out of samples on a large volume', () => {
    const spacing = [0.5, 0.5, 0.5];                  // step at multiplier 1 = 0.25 mm
    const diagonal = 900;                             // 3600 samples at multiplier 1; ultra would need 14400
    const m = sampleMultiplier('ultra', spacing, diagonal);
    const samples = diagonal / (m * ((0.5 + 0.5 + 0.5) / 6));
    expect(m).toBeGreaterThan(0.25);
    expect(samples).toBeLessThanOrEqual(MAX_SAMPLES_PER_RAY - 1);
  });

  it('falls back to the plain level when the size is unknown or nonsense', () => {
    expect(sampleMultiplier('high', null, 500)).toBe(0.5);
    expect(sampleMultiplier('high', [1, 1], 500)).toBe(0.5);
    expect(sampleMultiplier('high', [1, 1, 1], 0)).toBe(0.5);
    expect(sampleMultiplier('high', [0, 0, 0], 500)).toBe(0.5);
    expect(sampleMultiplier('high', [NaN, 1, 1], 500)).toBe(0.5);
  });
});
