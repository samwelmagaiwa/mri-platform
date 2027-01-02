import { cardiothoracicRatio, isPlausibleSpacing, profileAlong, roiStats, solveAxisScales, spacingScale, windowFromRoi, calibrationAlong } from './measure-tools';

const ramp = { cols: 10, rows: 10, data: Array.from({ length: 100 }, (_, i) => i % 10) }; // value = column

describe('measure tools', () => {
  it('samples a profile along a row', () => {
    const p = profileAlong(ramp, [0, 5], [9, 5])!;
    expect(p.lengthPx).toBeCloseTo(9);
    expect(p.values[0]).toBeCloseTo(0);
    expect(p.values.at(-1)).toBeCloseTo(9);
    expect(p.values.length).toBe(10);
  });
  it('computes ROI statistics for rectangles and circles', () => {
    const r = roiStats(ramp, 'rect', [[2, 2], [4, 4]])!;
    expect(r.min).toBe(2); expect(r.max).toBe(4); expect(r.count).toBe(9); expect(r.mean).toBeCloseTo(3);
    const c = roiStats(ramp, 'circle', [[5, 5], [7, 5]])!;
    expect(c.min).toBe(3); expect(c.max).toBe(7);
    expect(roiStats(ramp, 'rect', [[50, 50], [60, 60]])).toBeNull();
    expect(windowFromRoi(r)).toEqual({ center: 3, width: 2 });
  });
  it('scales spacing from a measured and a real length', () => {
    expect(spacingScale(20, 30)).toBe(1.5);
    expect(spacingScale(0, 30)).toBeNull();
    expect(spacingScale(10, -1)).toBeNull();
  });
  it('solves separate x/y scales from two axis-aligned segments', () => {
    const rowCos = [1, 0, 0] as const, colCos = [0, 1, 0] as const;
    const k = solveAxisScales([[0, 0, 0], [10, 0, 0], [0, 0, 0], [0, 20, 0]], 15, 20, rowCos, colCos)!;
    expect(k.kx).toBeCloseTo(1.5); expect(k.ky).toBeCloseTo(1);
  });
  it('falls back to one scale when the segments do not separate the axes', () => {
    const k = solveAxisScales([[0, 0, 0], [10, 0, 0], [0, 0, 0], [20, 0, 0]], 20, 40, [1, 0, 0], [0, 1, 0])!;
    expect(k.kx).toBeCloseTo(2); expect(k.ky).toBeCloseTo(2);
    expect(solveAxisScales([[0, 0, 0], [0, 0, 0], [0, 0, 0], [1, 0, 0]], 1, 1, [1, 0, 0], [0, 1, 0])).toBeNull();
  });
  it('rejects non-finite input instead of producing NaN results', () => {
    expect(profileAlong(ramp, [NaN, 0], [5, 5])).toBeNull();
    expect(roiStats(ramp, 'rect', [[0, 0], [Infinity, 3]])).toBeNull();
    expect(roiStats(ramp, 'rect', [[1, 1]])).toBeNull();
  });
  it('handles a zero-length profile and clamps to the image border', () => {
    const p = profileAlong(ramp, [3, 3], [3, 3])!;
    expect(p.lengthPx).toBe(0); expect(p.values.length).toBe(2);
    expect(profileAlong(ramp, [-5, 5], [20, 5])!.values[0]).toBeCloseTo(0);
  });
  it('flags implausible pixel sizes', () => {
    expect(isPlausibleSpacing(0.7)).toBeTrue();
    expect(isPlausibleSpacing(0.0001)).toBeFalse();
    expect(isPlausibleSpacing(5000)).toBeFalse();
    expect(isPlausibleSpacing(NaN)).toBeFalse();
  });
  it('computes the cardiothoracic ratio', () => {
    expect(cardiothoracicRatio(12, 30)).toBeCloseTo(0.4);
    expect(cardiothoracicRatio(0, 30)).toBeNull();
  });
});

describe('calibrationAlong', () => {
  const x = [1, 0, 0] as const;
  const y = [0, 1, 0] as const;

  it('stretches each image direction by its own calibration', () => {
    expect(calibrationAlong([100, 0, 0], x, y, 2, 1.5)).toBeCloseTo(2, 6);
    expect(calibrationAlong([0, -40, 0], x, y, 2, 1.5)).toBeCloseTo(1.5, 6);
    expect(calibrationAlong([30, 40, 0], x, y, 2, 1.5)).toBeCloseTo(Math.hypot(60, 60) / 50, 6);
  });

  it('follows the image axes whatever plane it lies in', () => {
    // Sagittal: image x runs to posterior (+y), image y to the feet (-z).
    expect(calibrationAlong([0, 0, -10], [0, 1, 0], [0, 0, -1], 2, 3)).toBeCloseTo(3, 6);
  });

  it('changes nothing for an empty vector', () => {
    expect(calibrationAlong([0, 0, 0], x, y, 2, 2)).toBe(1);
  });
});
