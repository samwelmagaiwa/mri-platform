import { VoxelGrid, clampIntoGrid } from './volume-bounds';

/** 10 x 20 x 30 voxels of 2 mm, the first voxel centred at world (100, 200, 300). */
const grid: VoxelGrid = {
  dimensions: [10, 20, 30],
  worldToIndex: (w) => [(w[0] - 100) / 2, (w[1] - 200) / 2, (w[2] - 300) / 2],
  indexToWorld: (i) => [100 + i[0] * 2, 200 + i[1] * 2, 300 + i[2] * 2],
};

describe('clampIntoGrid', () => {
  it('leaves a centre inside the volume alone', () => {
    expect(clampIntoGrid([110, 220, 330], grid)).toBeNull();
    expect(clampIntoGrid([100, 200, 300], grid)).toBeNull();            // first voxel
    expect(clampIntoGrid([118, 238, 358], grid)).toBeNull();            // last voxel
  });

  it('pulls a centre that was dragged past one side back to that edge, keeping the other coordinates', () => {
    expect(clampIntoGrid([160, 220, 330], grid)).toEqual([118, 220, 330]);
    expect(clampIntoGrid([50, 220, 330], grid)).toEqual([100, 220, 330]);
    expect(clampIntoGrid([110, 220, 9999], grid)).toEqual([110, 220, 358]);
  });

  it('clamps every axis at once', () => {
    expect(clampIntoGrid([-500, 500, -500], grid)).toEqual([100, 238, 300]);
  });

  it('does nothing when it cannot judge', () => {
    expect(clampIntoGrid(null, grid)).toBeNull();
    expect(clampIntoGrid([1, 2, 3], null)).toBeNull();
    expect(clampIntoGrid([NaN, 0, 0], grid)).toBeNull();
    expect(clampIntoGrid([1, 2], grid)).toBeNull();
    expect(clampIntoGrid([0, 0, 0], { ...grid, dimensions: [10, 20] })).toBeNull();
  });

  it('works for a tilted grid (the test is in voxel space)', () => {
    const tilted: VoxelGrid = {
      dimensions: [10, 10, 10],
      worldToIndex: (w) => [w[0] + w[1], w[1] - w[0], w[2]],        // a skewed grid: index = (x + y, y - x, z)
      indexToWorld: (i) => [(i[0] - i[1]) / 2, (i[0] + i[1]) / 2, i[2]],
    };
    expect(clampIntoGrid([2, 2, 5], tilted)).toBeNull();            // index (4, 0, 5): inside
    expect(clampIntoGrid([20, 20, 5], tilted)).toEqual([4.5, 4.5, 5]); // index (40, 0, 5) is clamped to (9, 0, 5)
  });
});
