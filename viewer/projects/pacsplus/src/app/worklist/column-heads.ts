import type { TranslationKey } from '../core/i18n/en';
import { GRIDS, GridId, GridLayout, visibleColumns } from './grid-columns';

/** A column of one of the tables: its title, the sort it triggers, and how its cell shows a row. */
export interface ColumnHead<T> {
  id: string;
  label: TranslationKey;
  sort?: string;
  center?: boolean;
  /** The cell that carries the row's emphasis (urgent and stat exams colour it). */
  key?: boolean;
  /** The text of the cell (also what a column is fitted to). */
  text: (row: T) => string | null | undefined;
  /** For the status cell: its state, which colours it (a CSS hook, not text). */
  state?: (row: T) => string;
}

export type ColumnDefs<T> = Readonly<Record<string, Omit<ColumnHead<T>, 'id'>>>;

/**
 * Pairs every column the table can show with its definition. A column with no definition is a programming error (a
 * stored layout may name it), so it fails loudly here, in tests, instead of leaving a blank header on a user's screen.
 */
export function buildHeads<T>(grid: GridId, defs: ColumnDefs<T>): readonly ColumnHead<T>[] {
  return GRIDS[grid].columns.map((c) => {
    const def = Object.prototype.hasOwnProperty.call(defs, c.id) ? defs[c.id] : undefined;
    if (!def) throw new Error(`The ${grid} table has no definition for its "${c.id}" column.`);
    return { id: c.id, ...def };
  });
}

/** The heads of the visible columns, in the order the layout shows them. */
export function headsInOrder<T>(grid: GridId, heads: readonly ColumnHead<T>[], layout: GridLayout): ColumnHead<T>[] {
  const byId = new Map(heads.map((h) => [h.id, h]));
  return visibleColumns(grid, layout).map((c) => byId.get(c.id)).filter((h): h is ColumnHead<T> => !!h);
}
