import { ViewImage, ViewSeries } from '../exam.model';
import { checkMpr } from './mpr-eligibility';

function series(over: Partial<ViewSeries> = {}, count = 20, z = (i: number) => i * 2): ViewSeries {
  const images: ViewImage[] = Array.from({ length: count }, (_, i) => ({
    imageId: `x:${i}`, sopUid: `1.${i}`, instanceNumber: i + 1, position: [0, 0, z(i)], sliceLocation: z(i), sliceThickness: 2, frames: 1,
  }));
  return {
    key: 'e/s', examKey: 'e', seriesUid: 's', number: 1, modality: 'CT', description: '', images, frameOfReferenceUid: '1', orientation: [1, 0, 0, 0, 1, 0],
    rows: 64, columns: 64, pixelSpacing: [1, 1], ...over,
  };
}

describe('checkMpr', () => {
  it('accepts an even axial stack', () => {
    const r = checkMpr(series());
    expect(r.ok).toBeTrue();
    expect(r.message).toBe('');
    expect(r.spacing).toBeCloseTo(2, 6);
    expect(r.slices).toBe(20);
  });

  it('accepts a stack in descending order and warns about uneven spacing', () => {
    expect(checkMpr(series({}, 20, (i) => -i * 2)).ok).toBeTrue();
    const r = checkMpr(series({}, 20, (i) => i * 2 + (i === 10 ? 1.2 : 0)));
    expect(r.ok).toBeTrue();
    expect(r.message).toContain('uneven');
  });

  it('refuses what cannot be reformatted, with a reason', () => {
    expect(checkMpr(null).ok).toBeFalse();
    expect(checkMpr(series({ modality: 'CR' })).message).toContain('CT, MR');
    expect(checkMpr(series({}, 5)).message).toContain('too few');
    expect(checkMpr(series({ orientation: null })).message).toContain('orientation');
    expect(checkMpr(series({}, 20, () => 3)).message).toContain('duplicated');
    const multi = series();
    multi.images[3].frames = 12;
    expect(checkMpr(multi).message).toContain('Multi-frame');
    const gap = series();
    gap.images[4].position = null;
    expect(checkMpr(gap).message).toContain('no position');
    const bad = series();
    bad.images[2].position = [0, 0, Number.NaN];
    expect(checkMpr(bad).ok).toBeFalse();
  });

  it('refuses a volume that would not fit in memory', () => {
    const big = checkMpr(series({ rows: 1024, columns: 1024 }, 400));
    expect(big.ok).toBeFalse();
    expect(big.message).toContain('too large');
    expect(checkMpr(series({ rows: 512, columns: 512 }, 449)).ok).toBeTrue(); // the real chest CT: ≈470 MB
  });
});
