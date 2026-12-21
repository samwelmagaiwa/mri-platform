import { SECTION_IDS, SectionId } from './section-order';

/** How the worklist's panes are sized and which sections are folded away. Persisted per user (untrusted when read back). */
export interface WorklistLayout {
  /** Width in px of the patient's-exams pane. */
  histWidth: number;
  /** Width in px of the report-controls pane. */
  sideWidth: number;
  /** Share (0..1) of the room the exam grid takes when the grid and the report are both open. */
  gridShare: number;
  /** Sections folded to their title bar. */
  collapsed: SectionId[];
}

export type SplitKey = 'histWidth' | 'sideWidth' | 'gridShare';

/** The sizes the worklist opens with, and the range each can be dragged through. */
export const DEFAULT_LAYOUT: Readonly<WorklistLayout> = { histWidth: 300, sideWidth: 190, gridShare: 0.535, collapsed: [] };
export const SPLIT_LIMITS: Readonly<Record<SplitKey, readonly [number, number]>> = {
  histWidth: [120, 700],
  sideWidth: [140, 420],
  gridShare: [0.15, 0.85],
};

/** The viewer's exam-list panel (px). */
export const EXAM_LIST_DEFAULT = 190;
export const EXAM_LIST_LIMITS: readonly [number, number] = [140, 480];

export function clampTo(value: number, [lo, hi]: readonly [number, number]): number {
  return Math.min(hi, Math.max(lo, value));
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A usable size: the stored one when it is a number (kept in range), otherwise the default. */
function size(stored: unknown, fallback: number, limits: readonly [number, number]): number {
  return finite(stored) ? clampTo(stored, limits) : fallback;
}

/**
 * The layout to show. Stored values come from localStorage, so anything that is not a number is ignored, numbers are
 * kept inside their range, and only known, distinct section ids can be folded: a damaged value cannot make the
 * worklist unusable.
 */
export function sanitizeLayout(stored: unknown): WorklistLayout {
  const raw = (stored && typeof stored === 'object' ? stored : {}) as Record<string, unknown>;
  const collapsed: SectionId[] = [];
  if (Array.isArray(raw['collapsed'])) {
    for (const v of raw['collapsed']) {
      if (typeof v === 'string' && (SECTION_IDS as readonly string[]).includes(v) && !collapsed.includes(v as SectionId)) collapsed.push(v as SectionId);
    }
  }
  return {
    histWidth: size(raw['histWidth'], DEFAULT_LAYOUT.histWidth, SPLIT_LIMITS.histWidth),
    sideWidth: size(raw['sideWidth'], DEFAULT_LAYOUT.sideWidth, SPLIT_LIMITS.sideWidth),
    gridShare: size(raw['gridShare'], DEFAULT_LAYOUT.gridShare, SPLIT_LIMITS.gridShare),
    collapsed,
  };
}

export function sanitizeExamListWidth(stored: unknown): number {
  return size(stored, EXAM_LIST_DEFAULT, EXAM_LIST_LIMITS);
}

/** Folds a section, or opens it again; returns a new list. */
export function toggleCollapsed(collapsed: readonly SectionId[], id: SectionId): SectionId[] {
  return collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id];
}

/**
 * The flex-grow of a section whose size is shared (grid and report): proportional to its share, and large enough
 * that two open sections always fill the room. Folded sections, and sections that are never resized, return null.
 */
export function sectionGrow(id: SectionId, layout: WorklistLayout): number | null {
  if (layout.collapsed.includes(id)) return null;
  if (id === 'grid') return layout.gridShare * 100;
  if (id === 'report') return (1 - layout.gridShare) * 100;
  return null;
}

/** The section that carries the divider between the grid and the report: the upper of the two, when both are open. */
export function splitOwner(order: readonly SectionId[], collapsed: readonly SectionId[]): SectionId | null {
  if (collapsed.includes('grid') || collapsed.includes('report')) return null;
  return order.find((id) => id === 'grid' || id === 'report') ?? null;
}
