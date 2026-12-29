/**
 * "Worklist Configuration" (the wrench icon): which toolbar buttons and filter fields the worklist shows, and what Enter,
 * a double click and a click on an unread exam do. The same idea as PACSPLUS's dialog, limited to what this worklist has.
 * Stored per user in the preferences, and always read back through `sanitizeWorklistConfig`: what comes from storage is
 * never trusted.
 */

/** Toolbar buttons the user may hide (Refresh, Worklist Configuration, Preferences and Log off always stay). */
export const CONFIG_BUTTONS = ['open', 'compare', 'report', 'print', 'scp', 'folder', 'import', 'retrieve', 'modify', 'merge', 'split', 'refer', 'help'] as const;
export type ConfigButton = (typeof CONFIG_BUTTONS)[number];

/** Filter fields the user may hide (the free-text search and the date range have their own switches). */
export const CONFIG_FILTERS = ['patientId', 'patientName', 'modality', 'studyDesc', 'report', 'priority', 'accession', 'dept'] as const;
export type ConfigFilter = (typeof CONFIG_FILTERS)[number];

export const ENTER_ACTIONS = ['open', 'new-old', 'search', 'none'] as const;
export const CLICK_ACTIONS = ['open', 'new-old', 'none'] as const;
export type EnterAction = (typeof ENTER_ACTIONS)[number];
export type ClickAction = (typeof CLICK_ACTIONS)[number];

export interface WorklistConfig {
  hiddenButtons: ConfigButton[];
  hiddenFilters: ConfigFilter[];
  /** The study-date range. When it is hidden no date limit is applied, so nothing is held back by a range nobody can see. */
  showDateFilter: boolean;
  /** Entering a patient ID searches every date, whatever the range says. */
  patientIdSearchesAllDates: boolean;
  /** Selecting an unread exam moves the cursor to the report box. */
  unreadGoesToReport: boolean;
  enterKey: EnterAction;
  doubleClick: ClickAction;
}

export const DEFAULT_WORKLIST_CONFIG: Readonly<WorklistConfig> = Object.freeze({
  hiddenButtons: [], hiddenFilters: [], showDateFilter: true,
  patientIdSearchesAllDates: false, unreadGoesToReport: false, enterKey: 'open', doubleClick: 'open',
});

function pickKnown<T extends string>(value: unknown, known: readonly T[]): T[] {
  if (!Array.isArray(value)) return [];
  return known.filter((k) => value.includes(k)); // known ids only, in their own order, each once
}

const oneOf = <T extends string>(value: unknown, known: readonly T[], fallback: T): T =>
  typeof value === 'string' && (known as readonly string[]).includes(value) ? (value as T) : fallback;

const bool = (value: unknown, fallback: boolean): boolean => (typeof value === 'boolean' ? value : fallback);

/** A complete, valid configuration from whatever is stored (nothing, an older shape, or damaged data). */
export function sanitizeWorklistConfig(raw: unknown): WorklistConfig {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_WORKLIST_CONFIG;
  return {
    hiddenButtons: pickKnown(r['hiddenButtons'], CONFIG_BUTTONS),
    hiddenFilters: pickKnown(r['hiddenFilters'], CONFIG_FILTERS),
    showDateFilter: bool(r['showDateFilter'], d.showDateFilter),
    patientIdSearchesAllDates: bool(r['patientIdSearchesAllDates'], d.patientIdSearchesAllDates),
    unreadGoesToReport: bool(r['unreadGoesToReport'], d.unreadGoesToReport),
    enterKey: oneOf(r['enterKey'], ENTER_ACTIONS, d.enterKey),
    doubleClick: oneOf(r['doubleClick'], CLICK_ACTIONS, d.doubleClick),
  };
}

/** The date range sent to the server: none when the range is hidden, or when a patient ID is searched and that should ignore dates. */
export function dateRange(
  cfg: Pick<WorklistConfig, 'showDateFilter' | 'patientIdSearchesAllDates'>,
  f: { dateOn: boolean; fromOn: boolean; toOn: boolean; from: string; to: string; patientId: string },
): { fromDate?: string; toDate?: string } {
  if (!cfg.showDateFilter || !f.dateOn) return {};
  if (cfg.patientIdSearchesAllDates && f.patientId.trim()) return {};
  return { fromDate: f.fromOn ? f.from : undefined, toDate: f.toOn ? f.to : undefined };
}

/**
 * Dates left on "today" follow the calendar in a worklist that stays open over midnight; a date set to anything else
 * stays as typed. A range that ends today keeps ending today. Null when nothing needs to move.
 */
export function rollDates(f: { from: string; to: string }, previousDay: string, today: string): { from: string; to: string } | null {
  if (previousDay === today || f.to !== previousDay) return null;
  return { from: f.from === previousDay ? today : f.from, to: today };
}

/** True when two configurations are the same (for "nothing to save", and for the Load Default button). */
export function sameConfig(a: WorklistConfig, b: WorklistConfig): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
