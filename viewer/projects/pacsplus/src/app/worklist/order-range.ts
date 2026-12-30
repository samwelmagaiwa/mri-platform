/**
 * The HIS is asked for one stretch of this many days per request, so that each request answers in time. A range of any
 * length is read stretch by stretch.
 */
export const ORDER_CHUNK_DAYS = 31;

/** The first request of a long range is kept small, so that the newest orders are on screen within a couple of seconds. */
export const ORDER_FIRST_DAYS = 8;

/** An earlier year is one still being typed into the date box; listing from it would call the HIS for centuries. */
const FIRST_PLAUSIBLE_DATE = '1900-01-01';

export type OrderQuery =
  /** One day; no `date` means the server's today. */
  | { kind: 'day'; date?: string }
  | { kind: 'range'; from: string; to: string }
  | { kind: 'reversed' }
  | { kind: 'unfinished' };

export interface DayStretch {
  from: string;
  to: string;
}

const DAY_MS = 86_400_000;

/**
 * What to ask the HIS for, given the worklist's date boxes (dates as yyyy-MM-dd, absent or empty when a box is off).
 * Without a first date it is one day, the second date; without a second date the range runs up to today.
 */
export function orderQuery(fromDate: string | undefined, toDate: string | undefined, today: string): OrderQuery {
  if ([fromDate, toDate].some((d) => !!d && d < FIRST_PLAUSIBLE_DATE)) return { kind: 'unfinished' };
  if (!fromDate) return { kind: 'day', date: toDate || undefined };
  const to = toDate || (fromDate > today ? fromDate : today);
  if (fromDate > to) return { kind: 'reversed' };
  if (fromDate === to) return { kind: 'day', date: to };
  return { kind: 'range', from: fromDate, to };
}

/** The range cut into stretches of at most `size` days (the newest one at most `newest`), newest first. Both ends count. */
export function dayStretches(from: string, to: string, size = ORDER_CHUNK_DAYS, newest = size): DayStretch[] {
  // Both parse as UTC midnight, so every step is a whole number of days.
  const first = Date.parse(from);
  const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
  const stretches: DayStretch[] = [];
  for (let last = Date.parse(to), span = newest; last >= first; last -= span * DAY_MS, span = size) {
    stretches.push({ from: day(Math.max(first, last - (span - 1) * DAY_MS)), to: day(last) });
  }
  return stretches;
}

/** How many days a stretch covers. */
export function dayCount(s: DayStretch): number {
  return (Date.parse(s.to) - Date.parse(s.from)) / DAY_MS + 1;
}

/** How many missing days are named before the rest are only counted. */
const NAMED_DAYS = 3;

/** The days the HIS could not return, oldest first, as the user can quote them: "2026-12-01" or "a, b, c (+2)". */
export function missingDays(days: readonly string[]): string {
  const sorted = [...days].sort();
  const rest = sorted.length - NAMED_DAYS;
  return sorted.slice(0, NAMED_DAYS).join(', ') + (rest > 0 ? ` (+${rest})` : '');
}
