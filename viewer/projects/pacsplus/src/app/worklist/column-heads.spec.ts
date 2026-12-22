import { GRIDS, GridId, defaultLayout, withColumns } from './grid-columns';
import { ColumnDefs, buildHeads, headsInOrder } from './column-heads';

const defsFor = (grid: GridId): ColumnDefs<{ v: string }> =>
  Object.fromEntries(GRIDS[grid].columns.map((c) => [c.id, { label: 'wl.colPatientId' as const, text: (r: { v: string }) => `${c.id}:${r.v}` }]));

describe('column heads', () => {
  it('pairs every column of the table with its definition, in the table\'s order', () => {
    for (const grid of Object.keys(GRIDS) as GridId[]) {
      expect(buildHeads(grid, defsFor(grid)).map((h) => h.id)).toEqual(GRIDS[grid].columns.map((c) => c.id));
    }
  });

  it('fails loudly when a column has no definition', () => {
    const defs = { ...defsFor('history') } as Record<string, unknown>;
    delete defs['modality'];
    expect(() => buildHeads('history', defs as ColumnDefs<unknown>)).toThrowError(/modality/);
    expect(() => buildHeads('history', {} as ColumnDefs<unknown>)).toThrow();
  });

  it('does not take a definition from the prototype chain', () => {
    expect(() => buildHeads('history', Object.create(defsFor('history')) as ColumnDefs<{ v: string }>)).toThrow();
  });

  it('lists the visible heads in the order of the layout', () => {
    const heads = buildHeads('exams', defsFor('exams'));
    expect(headsInOrder('exams', heads, defaultLayout('exams')).map((h) => h.id)).toEqual(GRIDS.exams.columns.filter((c) => c.shown).map((c) => c.id));
    const l = withColumns('exams', defaultLayout('exams'), ['priority', 'patientName']);
    const shown = headsInOrder('exams', heads, l);
    expect(shown.map((h) => h.id)).toEqual(['priority', 'patientName']);
    expect(shown[0].text({ v: 'x' })).toBe('priority:x');
  });
});
