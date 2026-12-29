import { SECTION_IDS, moveSection, sanitizeSectionOrder } from './section-order';

describe('section order', () => {
  it('uses the default order when nothing usable is stored', () => {
    for (const bad of [undefined, null, 'grid', 42, {}, []]) expect(sanitizeSectionOrder(bad)).toEqual([...SECTION_IDS]);
  });

  it('keeps a valid stored order', () => {
    expect(sanitizeSectionOrder(['report', 'grid', 'filters'])).toEqual(['report', 'grid', 'filters']);
  });

  it('drops the former search section from an order saved by an earlier version', () => {
    expect(sanitizeSectionOrder(['report', 'search', 'grid', 'filters'])).toEqual(['report', 'grid', 'filters']);
  });

  it('drops unknown and duplicate ids and appends missing sections, so none can be hidden', () => {
    expect(sanitizeSectionOrder(['grid', 'evil', 'grid', 7, '__proto__', 'report'])).toEqual(['grid', 'report', 'filters']);
  });

  it('moves a section up or down and clamps the target', () => {
    const o = [...SECTION_IDS];
    expect(moveSection(o, 2, 0)).toEqual(['report', 'filters', 'grid']);
    expect(moveSection(o, 0, 2)).toEqual(['grid', 'report', 'filters']);
    expect(moveSection(o, 1, 99)).toEqual(['filters', 'report', 'grid']);
    expect(moveSection(o, 2, -5)).toEqual(['report', 'filters', 'grid']);
  });

  it('ignores an invalid source index and never mutates its input', () => {
    const o = [...SECTION_IDS];
    expect(moveSection(o, 9, 0)).toEqual(o);
    expect(moveSection(o, Number.NaN, 0)).toEqual(o);
    moveSection(o, 0, 3);
    expect(o).toEqual([...SECTION_IDS]);
  });
});
