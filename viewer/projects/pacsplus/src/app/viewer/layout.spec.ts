import { assignSlots, clampLayout, compareLayout, fitGrid, layoutLabel, MAX_TILES, scrollFirst, totalTiles } from './layout';
import { directionLabel, nearestIndex, orientationLabels, sliceNormal } from './sync';

describe('layout', () => {
  it('lets every grid offered in the Layout menu through unchanged', () => {
    for (const [r, c] of [[1, 1], [2, 1], [1, 2], [2, 2], [2, 3], [3, 3], [1, 3], [3, 1], [2, 4], [4, 2], [3, 4], [4, 3], [4, 4]]) {
      const l = clampLayout({ seriesRows: r, seriesCols: c, imageRows: 1, imageCols: 1 });
      expect([l.seriesRows, l.seriesCols]).withContext(`${r}x${c}`).toEqual([r, c]);
    }
  });
  it('clamps to the tile budget', () => {
    const l = clampLayout({ seriesRows: 6, seriesCols: 6, imageRows: 6, imageCols: 6 });
    expect(totalTiles(l)).toBeLessThanOrEqual(MAX_TILES);
  });
  it('clamps garbage input', () => {
    const l = clampLayout({ seriesRows: NaN, seriesCols: -3, imageRows: 0, imageCols: 99 });
    expect(l.seriesRows).toBe(1);
    expect(l.seriesCols).toBe(1);
    expect(totalTiles(l)).toBeLessThanOrEqual(MAX_TILES);
  });
  it('labels like the reference client', () => {
    expect(layoutLabel({ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 })).toBe('[1 Series (1 X 1)]');
    expect(layoutLabel({ seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 })).toBe('[4 Series (2 X 2)]');
  });
  it('shrinks the 2x2 grid to the series an exam has, and leaves any other layout alone', () => {
    const grid = { seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 };
    expect(fitGrid(grid, 0)).toEqual({ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 });
    expect(fitGrid(grid, 1)).toEqual({ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 });
    expect(fitGrid(grid, 2)).toEqual({ seriesRows: 1, seriesCols: 2, imageRows: 1, imageCols: 1 });
    for (const n of [3, 4, 20]) expect(fitGrid(grid, n)).toBe(grid);
    for (const mine of [{ seriesRows: 1, seriesCols: 3, imageRows: 1, imageCols: 1 }, { seriesRows: 2, seriesCols: 2, imageRows: 2, imageCols: 2 }, { seriesRows: 3, seriesCols: 3, imageRows: 1, imageCols: 1 }]) {
      expect(fitGrid(mine, 1)).toBe(mine);
    }
  });
  it('keeps the first image inside the stack', () => {
    expect(scrollFirst(0, -5, 10)).toBe(0);
    expect(scrollFirst(8, 5, 10)).toBe(9);
    expect(scrollFirst(3, 2, 0)).toBe(0);
  });
  it('assigns series to slots with empties', () => {
    expect(assignSlots(3, 4)).toEqual([0, 1, 2, null]);
    expect(assignSlots(6, 4, 4)).toEqual([4, 5, null, null]);
  });
  it('builds a compare layout with one column per exam', () => {
    expect(compareLayout(2).seriesCols).toBe(2);
    expect(compareLayout(9).seriesCols).toBe(4);
  });
});

describe('geometry', () => {
  const axial = [1, 0, 0, 0, 1, 0];
  it('computes the slice normal', () => {
    expect(sliceNormal(axial)).toEqual([0, 0, 1]);
    expect(sliceNormal([1, 0, 0, 1, 0, 0])).toBeNull();
    expect(sliceNormal([NaN, 0, 0, 0, 1, 0])).toBeNull();
  });
  it('finds the nearest slice', () => {
    expect(nearestIndex([0, 5, 10], 6)).toBe(1);
    expect(nearestIndex([], 1)).toBe(-1);
  });
  it('labels directions in LPS', () => {
    expect(directionLabel([1, 0, 0])).toBe('L');
    expect(directionLabel([0, -1, 0])).toBe('A');
    expect(directionLabel([-1, 1, 0])).toBe('RP');
  });
  it('labels an axial image like a radiologist expects', () => {
    // Axial: image right = patient left, top = anterior.
    const l = orientationLabels(axial, 0, false, false);
    expect(l).toEqual({ right: 'L', left: 'R', bottom: 'P', top: 'A' });
  });
  it('mirrors labels when flipped horizontally and rotates by 90 degrees', () => {
    expect(orientationLabels(axial, 0, true, false).right).toBe('R');
    const rot = orientationLabels(axial, 90, false, false);
    expect(rot.top).toBe('R');
    expect(rot.right).toBe('A');
  });
  it('returns no labels without an orientation', () => {
    expect(orientationLabels(null, 0, false, false).top).toBe('');
  });
});
