/** Pure layout arithmetic for the series-slot / image-tile grid (unit tested). */

export interface LayoutSpec {
  seriesRows: number;
  seriesCols: number;
  imageRows: number;
  imageCols: number;
}

export const MAX_TILES = 36;
export const SINGLE: LayoutSpec = { seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(Number.isFinite(n) ? n : lo)));

export function slotCount(l: LayoutSpec): number { return l.seriesRows * l.seriesCols; }
export function tilesPerSlot(l: LayoutSpec): number { return l.imageRows * l.imageCols; }
export function totalTiles(l: LayoutSpec): number { return slotCount(l) * tilesPerSlot(l); }

/** Forces a layout into range: 1–6 per dimension and at most MAX_TILES tiles in total. */
export function clampLayout(l: LayoutSpec): LayoutSpec {
  const out = {
    seriesRows: clamp(l.seriesRows, 1, 6), seriesCols: clamp(l.seriesCols, 1, 6),
    imageRows: clamp(l.imageRows, 1, 6), imageCols: clamp(l.imageCols, 1, 6),
  };
  while (totalTiles(out) > MAX_TILES) {
    if (out.imageRows >= out.imageCols && out.imageRows > 1) out.imageRows--;
    else if (out.imageCols > 1) out.imageCols--;
    else if (out.seriesRows >= out.seriesCols && out.seriesRows > 1) out.seriesRows--;
    else out.seriesCols--;
  }
  return out;
}

/** "[1 Series (1 X 1)]" – the layout text in the reference client's window title. */
export function layoutLabel(l: LayoutSpec): string {
  const imgs = tilesPerSlot(l) > 1 ? `, ${l.imageRows} X ${l.imageCols} images` : '';
  return `[${slotCount(l)} Series (${l.seriesRows} X ${l.seriesCols})${imgs}]`;
}

/** First image index of a slot after scrolling by `delta`, kept inside the stack. */
export function scrollFirst(first: number, delta: number, imageCount: number): number {
  if (imageCount <= 0) return 0;
  return Math.min(imageCount - 1, Math.max(0, first + delta));
}

/** Series index shown by each slot when the grid starts at `start`; null for an empty slot. */
export function assignSlots(seriesCount: number, slots: number, start = 0): (number | null)[] {
  return Array.from({ length: slots }, (_, i) => (start + i < seriesCount ? start + i : null));
}

/** Layout used by "Compare Exam": one column of slots per exam, side by side. */
export function compareLayout(examCount: number, seriesPerExam = 1): LayoutSpec {
  const cols = clamp(examCount, 1, 4);
  return clampLayout({ seriesRows: clamp(seriesPerExam, 1, 3), seriesCols: cols, imageRows: 1, imageCols: 1 });
}
