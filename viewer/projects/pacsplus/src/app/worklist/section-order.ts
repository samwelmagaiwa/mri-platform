/** The worklist's movable sections, top to bottom in the default layout. */
export const SECTION_IDS = ['filters', 'search', 'grid', 'report'] as const;
export type SectionId = (typeof SECTION_IDS)[number];

const KNOWN = new Set<string>(SECTION_IDS);

/**
 * The order to show: the stored one when it is usable, otherwise the default. Stored values are untrusted (they come
 * from localStorage), so unknown ids and duplicates are dropped and any missing section is appended in default
 * order: a damaged value can never hide a section.
 */
export function sanitizeSectionOrder(stored: unknown): SectionId[] {
  const out: SectionId[] = [];
  if (Array.isArray(stored)) {
    for (const v of stored) if (typeof v === 'string' && KNOWN.has(v) && !out.includes(v as SectionId)) out.push(v as SectionId);
  }
  for (const id of SECTION_IDS) if (!out.includes(id)) out.push(id);
  return out;
}

/** Moves one section to a new index (indices outside the list are clamped); returns a new array. */
export function moveSection(order: readonly SectionId[], from: number, to: number): SectionId[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= order.length) return [...order];
  const next = [...order];
  const [item] = next.splice(from, 1);
  next.splice(Math.min(Math.max(to, 0), next.length), 0, item);
  return next;
}
