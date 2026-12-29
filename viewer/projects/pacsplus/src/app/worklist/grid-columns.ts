import { computed, signal } from '@angular/core';

/**
 * The columns of the worklist's tables: which ones are shown, in what order, and how wide. Widths are adjustable like
 * the cells of a spreadsheet (drag the edge of a header, nudge it with the arrow keys, double-click it to fit the widest
 * cell) and the columns can be chosen and reordered from a dialog. All of it is stored per user, so it is untrusted when
 * read back: only known tables and known column ids are kept (each once), widths are whole numbers inside each column's
 * range, at least one column stays visible, and the CSS the layout turns into is built from numbers alone.
 */

export type GridId = 'exams' | 'orders' | 'history';

export interface ColumnLimits {
  /** Stable name of the column; the only thing a stored layout may refer to. */
  id: string;
  min: number;
  def: number;
  max: number;
  /** Shown until the user hides it. The extra columns (not part of the first release) are hidden by default. */
  shown: boolean;
  /** Added after layouts could already be saved: a saved layout that knows nothing of it shows it. */
  added?: boolean;
}

export interface GridSpec {
  /** Width in px of the fixed first column (the row icon), which is not adjustable. */
  lead: number;
  /** Every column the table can show, in its default order. */
  columns: readonly ColumnLimits[];
  /** How many leading columns the first stored format (a plain list of widths) described. */
  legacy: number;
}

const col = (id: string, min: number, def: number, max: number, shown = true): ColumnLimits => ({ id, min, def, max, shown });

export const GRIDS: Readonly<Record<GridId, GridSpec>> = {
  exams: {
    lead: 20,
    legacy: 9,
    columns: [
      col('patientId', 60, 112, 260), col('patientName', 80, 220, 420), col('sex', 28, 44, 80), col('age', 36, 58, 100),
      col('modality', 40, 70, 140), col('description', 80, 240, 600), col('studyDate', 90, 168, 260), col('report', 50, 84, 160),
      col('series', 36, 60, 120),
      col('images', 36, 60, 120, false), col('priority', 50, 76, 140, false),
    ],
  },
  orders: {
    lead: 20,
    legacy: 9,
    columns: [
      col('patientId', 60, 120, 260), col('patientName', 80, 220, 420), col('sex', 28, 44, 80), col('age', 36, 70, 120),
      col('modality', 40, 70, 140), col('service', 80, 240, 600), col('orderDate', 90, 168, 260), col('status', 50, 100, 200),
      col('seq', 30, 50, 120), { ...col('view', 36, 52, 90), added: true },
      col('orderNumber', 60, 120, 240, false), col('registrationNumber', 60, 120, 240, false), col('department', 60, 140, 320, false),
      col('orderType', 36, 60, 120, false), col('serviceCode', 50, 100, 240, false), col('testCode', 50, 100, 240, false),
    ],
  },
  history: {
    lead: 20,
    legacy: 3,
    columns: [col('patientId', 50, 100, 220), col('modality', 36, 60, 120), col('description', 60, 160, 480)],
  },
};

/** What is stored and shown for one table: the visible columns, in order, and the width of every column (hidden ones too). */
export interface GridLayout {
  columns: string[];
  widths: Record<string, number>;
}

export type GridLayouts = Partial<Record<GridId, GridLayout>>;

/** Room a cell keeps around its text when a column is fitted to its content: padding, grid line, sort mark. */
export const FIT_PADDING = 18;

/** A stored list longer than this cannot be a list of this app's columns. */
const MAX_STORED_IDS = 64;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

export function clampWidth(limits: ColumnLimits, width: number): number {
  return Math.min(limits.max, Math.max(limits.min, Math.round(isNum(width) ? width : limits.def)));
}

function limitsOf(grid: GridId, id: string): ColumnLimits | undefined {
  return GRIDS[grid].columns.find((c) => c.id === id);
}

/** The columns a table shows until the user changes it. */
export function defaultColumns(grid: GridId): string[] {
  return GRIDS[grid].columns.filter((c) => c.shown).map((c) => c.id);
}

export function defaultLayout(grid: GridId): GridLayout {
  return { columns: defaultColumns(grid), widths: Object.fromEntries(GRIDS[grid].columns.map((c) => [c.id, c.def])) };
}

/**
 * The layout to show for whatever was stored: a layout object, or the first format (a list of widths, one per column of
 * the first release). Anything else gives the defaults; anything partly wrong keeps only its sound parts.
 */
export function sanitizeLayout(grid: GridId, stored: unknown): GridLayout {
  const spec = GRIDS[grid];
  const base = defaultLayout(grid);
  if (Array.isArray(stored)) {
    if (stored.length !== spec.legacy) return base;
    spec.columns.filter((c) => !c.added).slice(0, spec.legacy).forEach((c, i) => { if (isNum(stored[i])) base.widths[c.id] = clampWidth(c, stored[i]); });
    return base;
  }
  if (!isPlainObject(stored)) return base;

  const widths = isPlainObject(stored['widths']) ? stored['widths'] : {};
  for (const c of spec.columns) if (own(widths, c.id) && isNum(widths[c.id])) base.widths[c.id] = clampWidth(c, widths[c.id] as number);

  if (Array.isArray(stored['columns'])) {
    const seen = new Set<string>();
    for (const id of stored['columns'].slice(0, MAX_STORED_IDS)) if (typeof id === 'string' && limitsOf(grid, id)) seen.add(id);
    if (seen.size) base.columns = [...seen];
    // Every layout this app saves has widths; a list of columns without them is shown as it is.
    if (isPlainObject(stored['widths'])) showAdded(spec, base.columns, widths);
  }
  return base;
}

/**
 * Puts each column the stored layout predates after its neighbour. A layout saved since holds a width for it, so hiding
 * it sticks.
 */
function showAdded(spec: GridSpec, columns: string[], widths: Record<string, unknown>): void {
  spec.columns.forEach((c, i) => {
    if (!c.added || !c.shown || own(widths, c.id) || columns.includes(c.id)) return;
    const before = spec.columns.slice(0, i).reverse().find((p) => columns.includes(p.id));
    columns.splice(before ? columns.indexOf(before.id) + 1 : columns.length, 0, c.id);
  });
}

/** The stored layouts of every table: unknown tables and values of an unknown shape are dropped. */
export function sanitizeGridColumns(stored: unknown): GridLayouts {
  const raw = (isPlainObject(stored) ? stored : {}) as Record<string, unknown>;
  const out: GridLayouts = {};
  for (const grid of Object.keys(GRIDS) as GridId[]) {
    if (!own(raw, grid)) continue;
    const v = raw[grid];
    if (isPlainObject(v) || (Array.isArray(v) && v.length === GRIDS[grid].legacy)) out[grid] = sanitizeLayout(grid, v);
  }
  return out;
}

/** The visible columns, in the order they are shown. */
export function visibleColumns(grid: GridId, layout: GridLayout): ColumnLimits[] {
  return sanitizeLayout(grid, layout).columns.map((id) => limitsOf(grid, id) as ColumnLimits);
}

/** The widths of the visible columns, left to right. */
export function columnWidths(grid: GridId, layout: GridLayout): number[] {
  const l = sanitizeLayout(grid, layout);
  return l.columns.map((id) => l.widths[id]);
}

/** A copy of `layout` with column `id` set to `width` (kept in range); the layout itself when `id` is not a column. */
export function withWidth(grid: GridId, layout: GridLayout, id: string, width: number): GridLayout {
  const limits = limitsOf(grid, id);
  const l = sanitizeLayout(grid, layout);
  if (!limits) return l;
  return { columns: l.columns, widths: { ...l.widths, [id]: clampWidth(limits, width) } };
}

/** A copy of `layout` showing `ids` (known ones only, each once, at least one; else the layout is unchanged). */
export function withColumns(grid: GridId, layout: GridLayout, ids: readonly string[]): GridLayout {
  const l = sanitizeLayout(grid, layout);
  const kept = [...new Set(ids.filter((id) => typeof id === 'string' && !!limitsOf(grid, id)))];
  return kept.length ? { columns: kept, widths: l.widths } : l;
}

/** `grid-template-columns` for a table: the fixed first column, the visible ones, then a filler for the rest. */
export function gridTemplate(grid: GridId, layout: GridLayout): string {
  return `${GRIDS[grid].lead}px ${columnWidths(grid, layout).map((x) => `${x}px`).join(' ')} minmax(0, 1fr)`;
}

/** The narrowest a row can be: below this the table scrolls sideways instead of squeezing its columns. */
export function gridMinWidth(grid: GridId, layout: GridLayout): number {
  return GRIDS[grid].lead + columnWidths(grid, layout).reduce((a, b) => a + b, 0);
}

/** Width that shows the widest of `texts` (and the header) in full, within the column's range. */
export function fitWidth(grid: GridId, id: string, texts: readonly string[], measure: (text: string) => number): number {
  const limits = limitsOf(grid, id);
  if (!limits) return 0;
  let widest = 0;
  for (const t of texts) {
    const w = measure(t);
    if (isNum(w) && w > widest) widest = w;
  }
  return clampWidth(limits, Math.ceil(widest) + FIT_PADDING);
}

const sameLayout = (a: GridLayout, b: GridLayout): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * One table's columns as the user sees them, with the drag in progress and the saving of the result. Indexes count the
 * visible columns, left to right, like the headers on screen.
 */
export class GridColumns {
  private readonly live = signal<GridLayout | null>(null);
  private base = 0;

  readonly layout = computed(() => this.live() ?? sanitizeLayout(this.grid, this.stored()));
  /** Ids of the visible columns, in order. */
  readonly columns = computed(() => this.layout().columns);
  /** Widths of the visible columns, in the same order. */
  readonly widths = computed(() => columnWidths(this.grid, this.layout()));
  readonly template = computed(() => gridTemplate(this.grid, this.layout()));
  readonly minWidth = computed(() => gridMinWidth(this.grid, this.layout()));

  constructor(
    readonly grid: GridId,
    /** The stored layout for this table (read reactively). */
    private readonly stored: () => unknown,
    /** Persists a finished change. */
    private readonly save: (layout: GridLayout) => void,
  ) {}

  private idAt(index: number, from: GridLayout = this.layout()): string | undefined {
    return Number.isInteger(index) ? from.columns[index] : undefined;
  }

  private commit(next: GridLayout): void {
    if (!sameLayout(next, sanitizeLayout(this.grid, this.stored()))) this.save(next);
  }

  begin(index: number): void {
    this.base = this.widths()[index] ?? 0;
    this.live.set(this.layout());
  }

  /** `delta` px from where the drag began. */
  drag(index: number, delta: number): void {
    const cur = this.live();
    const id = cur ? this.idAt(index, cur) : undefined;
    if (cur && id && isNum(delta)) this.live.set(withWidth(this.grid, cur, id, this.base + delta));
  }

  end(): void {
    const done = this.live();
    this.live.set(null);
    if (done) this.commit(done);
  }

  nudge(index: number, delta: number): void {
    const id = this.idAt(index);
    const cur = this.widths()[index];
    if (id && isNum(delta) && cur !== undefined) this.commit(withWidth(this.grid, this.layout(), id, cur + delta));
  }

  fit(index: number, texts: readonly string[], measure: (text: string) => number): void {
    const id = this.idAt(index);
    if (id) this.commit(withWidth(this.grid, this.layout(), id, fitWidth(this.grid, id, texts, measure)));
  }

  /** Every visible column to its content: `texts(i)` lists the header and cells of visible column `i`. */
  fitAll(texts: (index: number) => readonly string[], measure: (text: string) => number): void {
    let next = this.layout();
    next.columns.forEach((id, i) => { next = withWidth(this.grid, next, id, fitWidth(this.grid, id, texts(i), measure)); });
    this.commit(next);
  }

  /** Shows exactly `ids`, in that order (the dialog's result). */
  setColumns(ids: readonly string[]): void {
    this.commit(withColumns(this.grid, this.layout(), ids));
  }

  /** The default columns, order and widths. */
  reset(): void {
    this.commit(defaultLayout(this.grid));
  }
}
