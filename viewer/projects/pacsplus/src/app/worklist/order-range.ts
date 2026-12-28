/** The most days of HIS orders one request may ask for; the API enforces the same limit. */
export const MAX_ORDER_DAYS = 31;

export type OrderQuery =
  /** One day; no `date` means the server's today. */
  | { kind: 'day'; date?: string }
  | { kind: 'range'; from: string; to: string }
  | { kind: 'reversed' }
  | { kind: 'tooLong' };

const DAY_MS = 86_400_000;

/**
 * What to ask the HIS for, given the worklist's date boxes (dates as yyyy-MM-dd, absent or empty when a box is off).
 * Without a first date it is one day, the second date; without a second date the range runs up to today.
 */
export function orderQuery(fromDate: string | undefined, toDate: string | undefined, today: string): OrderQuery {
  if (!fromDate) return { kind: 'day', date: toDate || undefined };
  const to = toDate || (fromDate > today ? fromDate : today);
  if (fromDate > to) return { kind: 'reversed' };
  if (fromDate === to) return { kind: 'day', date: to };
  // Both parse as UTC midnight, so the difference is a whole number of days.
  if ((Date.parse(to) - Date.parse(fromDate)) / DAY_MS >= MAX_ORDER_DAYS) return { kind: 'tooLong' };
  return { kind: 'range', from: fromDate, to };
}
