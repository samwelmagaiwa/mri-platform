import { computed, signal } from '@angular/core';

/**
 * Column widths of the worklist's tables, adjustable like the cells of a spreadsheet: drag the edge of a header,
 * nudge it with the arrow keys, double-click it to fit the widest cell. Widths are stored per user, so they are
 * untrusted when read back: only known tables, whole numbers inside each column's range, and the exact number of
 * columns are kept, and the CSS the widths turn into is built from those numbers alone.
 */

export type GridId = 'exams' | 'orders' | 'history';

export interface ColumnLimits {
  min: number;
  def: number;
  max: number;
}

export interface GridSpec {
  /** Width in px of the fixed first column (the row icon), which is not adjustable. */
  lead: number;
  /** The adjustable columns, left to right. A flexible filler column after them takes whatever room is left. */
  columns: readonly ColumnLimits[];
}

const col = (min: number, def: number, max: number): ColumnLimits => ({ min, def, max });

export const GRIDS: Readonly<Record<GridId, GridSpec>> = {
  exams: {
    lead: 20,
    columns: [col(60, 112, 260), col(80, 220, 420), col(28, 44, 80), col(36, 58, 100), col(40, 70, 140), col(80, 240, 600), col(90, 168, 260), col(50, 84, 160), col(36, 60, 120)],
  },
  orders: {
    lead: 20,
    columns: [col(60, 120, 260), col(80, 220, 420), col(28, 44, 80), col(36, 70, 120), col(40, 70, 140), col(80, 240, 600), col(90, 168, 260), col(50, 100, 200), col(30, 50, 120)],
  },
  history: {
    lead: 20,
    columns: [col(50, 100, 220), col(36, 60, 120), col(60, 160, 480)],
  },
};

/** Room a cell keeps around its text when a column is fitted to its content: padding, grid line, sort mark. */
export const FIT_PADDING = 18;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function clampWidth(limits: ColumnLimits, width: number): number {
  return Math.min(limits.max, Math.max(limits.min, Math.round(isNum(width) ? width : limits.def)));
}

export function defaultWidths(grid: GridId): number[] {
  return GRIDS[grid].columns.map((c) => c.def);
}

/** The widths to show: the stored ones when they fit the table (right count, all numbers), kept in range; else the defaults. */
export function sanitizeWidths(grid: GridId, stored: unknown): number[] {
  const columns = GRIDS[grid].columns;
  if (!Array.isArray(stored) || stored.length !== columns.length) return defaultWidths(grid);
  return columns.map((c, i) => (isNum(stored[i]) ? clampWidth(c, stored[i]) : c.def));
}

/** The stored widths of every table; unknown tables and malformed lists are dropped. */
export function sanitizeGridColumns(stored: unknown): Partial<Record<GridId, number[]>> {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const out: Partial<Record<GridId, number[]>> = {};
  for (const id of Object.keys(GRIDS) as GridId[]) {
    if (Array.isArray(raw[id]) && (raw[id] as unknown[]).length === GRIDS[id].columns.length) out[id] = sanitizeWidths(id, raw[id]);
  }
  return out;
}

/** A copy of `widths` with column `index` set to `width` (kept in range); the list itself when the index is not a column. */
export function withWidth(grid: GridId, widths: readonly number[], index: number, width: number): number[] {
  const limits = GRIDS[grid].columns[index];
  if (!limits || !Number.isInteger(index)) return [...widths];
  return widths.map((w, i) => (i === index ? clampWidth(limits, width) : w));
}

/** `grid-template-columns` for a table: the fixed first column, the adjustable ones, then a filler for the rest. */
export function gridTemplate(grid: GridId, widths: readonly number[]): string {
  const w = sanitizeWidths(grid, widths);
  return `${GRIDS[grid].lead}px ${w.map((x) => `${x}px`).join(' ')} minmax(0, 1fr)`;
}

/** The narrowest a row can be: below this the table scrolls sideways instead of squeezing its columns. */
export function gridMinWidth(grid: GridId, widths: readonly number[]): number {
  return GRIDS[grid].lead + sanitizeWidths(grid, widths).reduce((a, b) => a + b, 0);
}

/** Width that shows the widest of `texts` (and the header) in full, within the column's range. */
export function fitWidth(grid: GridId, index: number, texts: readonly string[], measure: (text: string) => number): number {
  const limits = GRIDS[grid].columns[index];
  if (!limits) return 0;
  let widest = 0;
  for (const t of texts) {
    const w = measure(t);
    if (isNum(w) && w > widest) widest = w;
  }
  return clampWidth(limits, Math.ceil(widest) + FIT_PADDING);
}

/** The widths of one table as the user sees them, with the drag in progress and the saving of the result. */
export class GridColumns {
  private readonly live = signal<number[] | null>(null);
  private base = 0;

  readonly widths = computed(() => this.live() ?? sanitizeWidths(this.grid, this.stored()));
  readonly template = computed(() => gridTemplate(this.grid, this.widths()));
  readonly minWidth = computed(() => gridMinWidth(this.grid, this.widths()));

  constructor(
    readonly grid: GridId,
    /** The stored widths for this table (read reactively). */
    private readonly stored: () => unknown,
    /** Persists a finished change. */
    private readonly save: (widths: number[]) => void,
  ) {}

  begin(index: number): void {
    this.base = this.widths()[index] ?? 0;
    this.live.set([...this.widths()]);
  }

  /** `delta` px from where the drag began. */
  drag(index: number, delta: number): void {
    const cur = this.live();
    if (cur && isNum(delta)) this.live.set(withWidth(this.grid, cur, index, this.base + delta));
  }

  end(): void {
    const done = this.live();
    this.live.set(null);
    if (done && done.some((w, i) => w !== sanitizeWidths(this.grid, this.stored())[i])) this.save(done);
  }

  nudge(index: number, delta: number): void {
    const cur = this.widths();
    const next = withWidth(this.grid, cur, index, (cur[index] ?? 0) + delta);
    if (next.some((w, i) => w !== cur[i])) this.save(next);
  }

  fit(index: number, texts: readonly string[], measure: (text: string) => number): void {
    const cur = this.widths();
    const next = withWidth(this.grid, cur, index, fitWidth(this.grid, index, texts, measure));
    if (next.some((w, i) => w !== cur[i])) this.save(next);
  }

  /** Every column to its content: `texts(i)` lists the header and cells of column `i`. */
  fitAll(texts: (index: number) => readonly string[], measure: (text: string) => number): void {
    this.save(GRIDS[this.grid].columns.map((_, i) => fitWidth(this.grid, i, texts(i), measure)));
  }

  reset(): void {
    this.save(defaultWidths(this.grid));
  }
}
