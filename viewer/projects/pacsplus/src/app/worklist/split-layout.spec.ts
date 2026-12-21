import {
  DEFAULT_LAYOUT, EXAM_LIST_DEFAULT, EXAM_LIST_LIMITS, SPLIT_LIMITS, clampTo, sanitizeExamListWidth, sanitizeLayout, sectionGrow, splitOwner, toggleCollapsed,
} from './split-layout';

describe('sanitizeLayout', () => {
  it('uses the defaults for nothing, or for something that is not an object', () => {
    for (const bad of [undefined, null, 'x', 42, [], true]) expect(sanitizeLayout(bad)).toEqual(DEFAULT_LAYOUT);
  });

  it('keeps valid stored sizes', () => {
    const out = sanitizeLayout({ histWidth: 250, sideWidth: 200, gridShare: 0.4, collapsed: ['report'] });
    expect(out).toEqual({ histWidth: 250, sideWidth: 200, gridShare: 0.4, collapsed: ['report'] });
  });

  it('ignores sizes that are not finite numbers', () => {
    const out = sanitizeLayout({ histWidth: '250', sideWidth: NaN, gridShare: Infinity });
    expect(out.histWidth).toBe(DEFAULT_LAYOUT.histWidth);
    expect(out.sideWidth).toBe(DEFAULT_LAYOUT.sideWidth);
    expect(out.gridShare).toBe(DEFAULT_LAYOUT.gridShare);
  });

  it('keeps every size inside its range, so a pane can never be dragged out of reach', () => {
    const lo = sanitizeLayout({ histWidth: -50, sideWidth: 0, gridShare: -1 });
    expect([lo.histWidth, lo.sideWidth, lo.gridShare]).toEqual([SPLIT_LIMITS.histWidth[0], SPLIT_LIMITS.sideWidth[0], SPLIT_LIMITS.gridShare[0]]);
    const hi = sanitizeLayout({ histWidth: 1e9, sideWidth: 1e9, gridShare: 5 });
    expect([hi.histWidth, hi.sideWidth, hi.gridShare]).toEqual([SPLIT_LIMITS.histWidth[1], SPLIT_LIMITS.sideWidth[1], SPLIT_LIMITS.gridShare[1]]);
  });

  it('folds only known, distinct sections', () => {
    expect(sanitizeLayout({ collapsed: ['grid', 'bogus', 'grid', 7, 'filters'] }).collapsed).toEqual(['grid', 'filters']);
    expect(sanitizeLayout({ collapsed: 'grid' }).collapsed).toEqual([]);
  });
});

describe('sanitizeExamListWidth', () => {
  it('defaults and clamps', () => {
    expect(sanitizeExamListWidth(undefined)).toBe(EXAM_LIST_DEFAULT);
    expect(sanitizeExamListWidth('wide')).toBe(EXAM_LIST_DEFAULT);
    expect(sanitizeExamListWidth(10)).toBe(EXAM_LIST_LIMITS[0]);
    expect(sanitizeExamListWidth(5000)).toBe(EXAM_LIST_LIMITS[1]);
    expect(sanitizeExamListWidth(260)).toBe(260);
  });
});

describe('collapsing sections', () => {
  it('toggles a section without changing the others or the input', () => {
    const start = ['grid'] as const;
    expect(toggleCollapsed(start, 'report')).toEqual(['grid', 'report']);
    expect(toggleCollapsed(start, 'grid')).toEqual([]);
    expect(start).toEqual(['grid']);
  });

  it('gives the grid and the report proportional room, and a folded section none', () => {
    const l = { ...DEFAULT_LAYOUT, gridShare: 0.25, collapsed: [] };
    expect(sectionGrow('grid', l)).toBeCloseTo(25);
    expect(sectionGrow('report', l)).toBeCloseTo(75);
    expect(sectionGrow('filters', l)).toBeNull();
    expect(sectionGrow('grid', { ...l, collapsed: ['grid'] })).toBeNull();
  });

  it('carries the grid/report divider on the upper of the two, and only while both are open', () => {
    expect(splitOwner(['filters', 'search', 'grid', 'report'], [])).toBe('grid');
    expect(splitOwner(['report', 'filters', 'grid', 'search'], [])).toBe('report');
    expect(splitOwner(['filters', 'search', 'grid', 'report'], ['report'])).toBeNull();
    expect(splitOwner(['filters', 'search', 'grid', 'report'], ['filters'])).toBe('grid');
  });
});

describe('clampTo', () => {
  it('limits a value to a range', () => {
    expect(clampTo(5, [10, 20])).toBe(10);
    expect(clampTo(25, [10, 20])).toBe(20);
    expect(clampTo(15, [10, 20])).toBe(15);
  });
});
