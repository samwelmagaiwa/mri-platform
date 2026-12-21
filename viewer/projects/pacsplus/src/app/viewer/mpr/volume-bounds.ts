/** A volume's voxel grid: its size in voxels and the mapping between world (mm) and voxel index coordinates. */
export interface VoxelGrid {
  dimensions: ArrayLike<number>;
  worldToIndex(world: number[]): number[];
  indexToWorld(index: number[]): number[];
}

/**
 * Where the crosshair centre must go to be inside the volume, or null when it already is (or cannot be judged).
 * Dragging a reference line past the picture otherwise parks the centre in empty space, and the plane that passes
 * through it comes up black. The test is done in voxel indices so it is exact for a tilted acquisition too.
 */
export function clampIntoGrid(point: ArrayLike<number> | null | undefined, grid: VoxelGrid | null | undefined): [number, number, number] | null {
  if (!point || !grid || point.length < 3 || grid.dimensions.length < 3) return null;
  const world = [point[0], point[1], point[2]];
  if (!world.every(Number.isFinite)) return null;
  const index = grid.worldToIndex(world);
  if (index.length < 3 || !index.every(Number.isFinite)) return null;
  const inside = [0, 1, 2].map((i) => Math.min(Math.max(index[i], 0), Math.max(0, grid.dimensions[i] - 1)));
  if (inside.every((v, i) => Math.abs(v - index[i]) < 1e-6)) return null;
  const out = grid.indexToWorld(inside);
  return out.every(Number.isFinite) ? [out[0], out[1], out[2]] : null;
}
