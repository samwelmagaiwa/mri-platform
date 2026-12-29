import { signal } from '@angular/core';
import {
  FIT_PADDING, GRIDS, GridColumns, GridId, GridLayout, clampWidth, columnWidths, defaultColumns, defaultLayout, fitWidth, gridMinWidth, gridTemplate,
  sanitizeGridColumns, sanitizeLayout, visibleColumns, withColumns, withWidth,
} from './grid-columns';

const IDS = Object.keys(GRIDS) as GridId[];
const measure = (t: string) => t.length * 7;
const widthOf = (grid: GridId, id: string) => GRIDS[grid].columns.find((c) => c.id === id)!;

describe('grid columns', () => {
  it('has sensible limits for every column, and unique ids', () => {
    for (const id of IDS) {
      const ids = GRIDS[id].columns.map((c) => c.id);
      expect(new Set(ids).size).withContext(id).toBe(ids.length);
      for (const c of GRIDS[id].columns) {
        expect(c.min).toBeGreaterThanOrEqual(20);
        expect(c.min).toBeLessThanOrEqual(c.def);
        expect(c.def).toBeLessThanOrEqual(c.max);
      }
    }
  });

  it('shows the first-release columns and the ones added since, and keeps the extra ones hidden', () => {
    for (const id of IDS) {
      const spec = GRIDS[id];
      const firstRelease = spec.columns.filter((c) => !c.added).slice(0, spec.legacy);
      expect(defaultColumns(id)).toEqual(spec.columns.filter((c) => c.added || firstRelease.includes(c)).map((c) => c.id));
      expect(spec.columns.filter((c) => !c.added).slice(spec.legacy).every((c) => !c.shown)).withContext(id).toBeTrue();
    }
  });

  describe('a column added after layouts were saved', () => {
    const saved = { columns: ['patientName', 'status', 'seq', 'orderNumber'], widths: { patientName: 200, seq: 60 } };

    it('shows up after its neighbour in a layout that knows nothing of it', () => {
      expect(sanitizeLayout('orders', saved).columns).toEqual(['patientName', 'status', 'seq', 'view', 'orderNumber']);
      expect(sanitizeLayout('orders', { columns: ['patientName'], widths: {} }).columns).toEqual(['patientName', 'view']);
    });

    it('stays hidden once the user has hidden it', () => {
      const hidden = withColumns('orders', sanitizeLayout('orders', saved), ['patientName', 'seq']);
      expect(sanitizeLayout('orders', hidden).columns).toEqual(['patientName', 'seq']);
    });
  });

  describe('sanitizeLayout', () => {
    it('gives the defaults for anything that is not a layout', () => {
      for (const bad of [undefined, null, 5, 'x', true, [], [1, 2], { length: 9 }, () => 1]) {
        expect(sanitizeLayout('exams', bad)).withContext(String(bad)).toEqual(defaultLayout('exams'));
      }
    });

    it('reads the first stored format (one width per original column), inside each range', () => {
      const old = [130, 230, 50, 60, 80, 250, 170, 90, 70];
      const l = sanitizeLayout('exams', old);
      expect(l.columns).toEqual(defaultColumns('exams'));
      GRIDS.exams.columns.slice(0, 9).forEach((c, i) => expect(l.widths[c.id]).toBe(clampWidth(c, old[i])));
      expect(l.widths['images']).toBe(widthOf('exams', 'images').def);
    });

    it('clamps old widths and replaces entries that are not finite numbers with the default', () => {
      const l = sanitizeLayout('history', [1, 99999, 100.6]);
      expect(columnWidths('history', l)).toEqual([GRIDS.history.columns[0].min, GRIDS.history.columns[1].max, 101]);
      const d = defaultLayout('history');
      for (const junk of [[NaN, 'wide', null], [Infinity, -Infinity, undefined]]) expect(sanitizeLayout('history', junk)).toEqual(d);
      expect(columnWidths('history', sanitizeLayout('history', [90, 'wide', 200]))).toEqual([90, 60, 200]);
    });

    it('keeps a valid layout, in its order', () => {
      const stored = { columns: ['modality', 'patientName', 'images'], widths: { modality: 99, patientName: 300, images: 70 } };
      const l = sanitizeLayout('exams', stored);
      expect(l.columns).toEqual(['modality', 'patientName', 'images']);
      expect(l.widths['modality']).toBe(99);
      expect(l.widths['patientName']).toBe(300);
      expect(l.widths['images']).toBe(70);
      expect(l.widths['patientId']).toBe(widthOf('exams', 'patientId').def);
    });

    it('drops unknown, repeated and non-text column ids', () => {
      const l = sanitizeLayout('exams', { columns: ['modality', 'evil', 'modality', 5, null, {}, '__proto__', 'constructor', 'age'] });
      expect(l.columns).toEqual(['modality', 'age']);
    });

    it('does not let an id of another table in', () => {
      expect(sanitizeLayout('history', { columns: ['service', 'modality'] }).columns).toEqual(['modality']);
    });

    it('falls back to the default columns when none of the stored ones is usable', () => {
      for (const columns of [[], ['x'], [1], 'modality', null, {}]) {
        expect(sanitizeLayout('exams', { columns }).columns).withContext(JSON.stringify(columns)).toEqual(defaultColumns('exams'));
      }
    });

    it('survives a huge list without keeping anything beyond what it can use', () => {
      const l = sanitizeLayout('exams', { columns: Array.from({ length: 100000 }, (_, i) => (i === 99990 ? 'age' : `x${i}`)) });
      expect(l.columns).toEqual(defaultColumns('exams'));
    });

    it('clamps widths and ignores widths that are not numbers, or belong to no column', () => {
      const l = sanitizeLayout('exams', { widths: { patientId: 1, patientName: 99999, sex: '44', age: NaN, modality: null, evil: 5, __proto__: { description: 1 } } });
      expect(l.widths['patientId']).toBe(widthOf('exams', 'patientId').min);
      expect(l.widths['patientName']).toBe(widthOf('exams', 'patientName').max);
      expect(l.widths['sex']).toBe(widthOf('exams', 'sex').def);
      expect(l.widths['age']).toBe(widthOf('exams', 'age').def);
      expect(l.widths['modality']).toBe(widthOf('exams', 'modality').def);
      expect(l.widths['description']).toBe(widthOf('exams', 'description').def);
      expect(Object.keys(l.widths).sort()).toEqual(GRIDS.exams.columns.map((c) => c.id).sort());
    });

    it('always returns a width for every column, hidden ones included', () => {
      for (const id of IDS) expect(Object.keys(sanitizeLayout(id, {}).widths).length).toBe(GRIDS[id].columns.length);
    });
  });

  describe('sanitizeGridColumns', () => {
    it('keeps known tables in either stored format and drops everything else', () => {
      const out = sanitizeGridColumns({
        exams: [112, 220, 44, 58, 70, 240, 168, 84, 60], orders: { columns: ['modality'] }, history: 'x', evil: [1], __proto__: { exams: [1] },
      });
      expect(Object.keys(out).sort()).toEqual(['exams', 'orders']);
      expect(out.orders?.columns).toEqual(['modality']);
    });
    it('drops a list of the wrong length (it cannot be told which columns it meant)', () => {
      expect(sanitizeGridColumns({ exams: [1, 2], orders: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] })).toEqual({});
    });
    it('is empty for junk', () => {
      for (const bad of [undefined, null, 3, 'x', [], [1]]) expect(sanitizeGridColumns(bad)).toEqual({});
    });
    it('is stable: sanitising its own output changes nothing', () => {
      const once = sanitizeGridColumns({ exams: { columns: ['age', 'sex'], widths: { age: 80 } } });
      expect(sanitizeGridColumns(once)).toEqual(once);
    });
  });

  describe('withWidth and withColumns', () => {
    it('changes one column, in range, and leaves the input alone', () => {
      const l = defaultLayout('history');
      expect(columnWidths('history', withWidth('history', l, 'modality', 90))).toEqual([100, 90, 160]);
      expect(withWidth('history', l, 'modality', 5).widths['modality']).toBe(GRIDS.history.columns[1].min);
      expect(withWidth('history', l, 'modality', 5000).widths['modality']).toBe(GRIDS.history.columns[1].max);
      expect(l).toEqual(defaultLayout('history'));
    });
    it('ignores an id that is not a column, and treats a width that is not a number as the default', () => {
      const l = defaultLayout('history');
      for (const id of ['', 'service', '__proto__', 'constructor']) expect(withWidth('history', l, id, 99)).toEqual(l);
      expect(withWidth('history', l, 'patientId', NaN).widths['patientId']).toBe(GRIDS.history.columns[0].def);
    });
    it('keeps the width of a hidden column', () => {
      const l = withWidth('exams', defaultLayout('exams'), 'images', 90);
      expect(withColumns('exams', l, ['patientId']).widths['images']).toBe(90);
    });
    it('shows exactly the known ids given, once each, in that order', () => {
      const l = withColumns('exams', defaultLayout('exams'), ['age', 'priority', 'age', 'nope', 'patientId']);
      expect(l.columns).toEqual(['age', 'priority', 'patientId']);
    });
    it('never hides every column', () => {
      const l = defaultLayout('exams');
      for (const ids of [[], ['nope'], [5 as never]]) expect(withColumns('exams', l, ids)).toEqual(l);
    });
  });

  describe('visible columns', () => {
    it('follow the layout order', () => {
      const l = withColumns('orders', defaultLayout('orders'), ['department', 'patientName', 'orderNumber']);
      expect(visibleColumns('orders', l).map((c) => c.id)).toEqual(['department', 'patientName', 'orderNumber']);
      expect(columnWidths('orders', l)).toEqual([widthOf('orders', 'department').def, widthOf('orders', 'patientName').def, widthOf('orders', 'orderNumber').def]);
    });
  });

  describe('the CSS it produces', () => {
    it('is numbers and units only, with a flexible filler last', () => {
      for (const id of IDS) {
        const t = gridTemplate(id, defaultLayout(id));
        expect(t).toMatch(/^\d+px( \d+px)+ minmax\(0, 1fr\)$/);
        expect(t.split(' ').length).toBe(defaultColumns(id).length + 3);
      }
    });
    it('follows the visible columns', () => {
      const l = withColumns('exams', defaultLayout('exams'), ['modality', 'age']);
      expect(gridTemplate('exams', l)).toBe('20px 70px 58px minmax(0, 1fr)');
      expect(gridMinWidth('exams', l)).toBe(20 + 70 + 58);
    });
    it('cannot be bent by hostile input', () => {
      const hostile = { columns: ['modality'], widths: { modality: 'red; background:url(x)' } } as unknown as GridLayout;
      expect(gridTemplate('history', hostile)).toMatch(/^\d+px( \d+px)+ minmax\(0, 1fr\)$/);
      const ids = { columns: ['modality; color:red', '1fr'], widths: {} } as unknown as GridLayout;
      expect(gridTemplate('history', ids)).toBe(gridTemplate('history', defaultLayout('history')));
    });
    it('reports the width of the fixed part plus all visible columns as the minimum', () => {
      const l = defaultLayout('exams');
      expect(gridMinWidth('exams', l)).toBe(GRIDS.exams.lead + columnWidths('exams', l).reduce((a, b) => a + b, 0));
    });
  });

  describe('fitWidth', () => {
    it('fits the widest text plus padding', () => {
      expect(fitWidth('exams', 'patientName', ['AB', 'ABCDEFGHIJ', 'ABC'], measure)).toBe(70 + FIT_PADDING);
    });
    it('stays inside the column\'s range', () => {
      expect(fitWidth('exams', 'patientName', ['x'], measure)).toBe(widthOf('exams', 'patientName').min);
      expect(fitWidth('exams', 'patientName', ['x'.repeat(5000)], measure)).toBe(widthOf('exams', 'patientName').max);
    });
    it('ignores a measure that returns nonsense, and an unknown column', () => {
      expect(fitWidth('exams', 'patientName', ['a', 'b'], () => NaN)).toBe(widthOf('exams', 'patientName').min);
      expect(fitWidth('exams', 'nope', ['a'], measure)).toBe(0);
    });
  });

  describe('GridColumns', () => {
    function make(initial: unknown = undefined, grid: GridId = 'history') {
      const stored = signal<unknown>(initial);
      const saved: GridLayout[] = [];
      const cols = new GridColumns(grid, () => stored(), (l) => { saved.push(l); stored.set(l); });
      return { cols, saved, stored };
    }

    it('starts from the defaults, or from a sane stored layout', () => {
      expect(make().cols.widths()).toEqual([100, 60, 160]);
      expect(make([90, 70, 200]).cols.widths()).toEqual([90, 70, 200]);
      expect(make('junk').cols.widths()).toEqual([100, 60, 160]);
      expect(make({ columns: ['description', 'patientId'] }).cols.columns()).toEqual(['description', 'patientId']);
    });

    it('follows a drag live and saves once, when it ends', () => {
      const { cols, saved } = make();
      cols.begin(2);
      cols.drag(2, 40);
      expect(cols.widths()[2]).toBe(200);
      cols.drag(2, 10);
      expect(cols.widths()[2]).toBe(170);
      expect(saved.length).toBe(0);
      cols.end();
      expect(saved.length).toBe(1);
      expect(saved[0].widths['description']).toBe(170);
      expect(cols.widths()[2]).toBe(170);
    });

    it('drags the column that is at that place on screen, even after a reorder', () => {
      const { cols } = make({ columns: ['description', 'modality'] });
      cols.begin(0);
      cols.drag(0, 30);
      cols.end();
      expect(cols.layout().widths['description']).toBe(190);
      expect(cols.layout().widths['modality']).toBe(60);
    });

    it('does not let a drag leave the column\'s range', () => {
      const { cols } = make();
      cols.begin(0);
      cols.drag(0, -9999);
      expect(cols.widths()[0]).toBe(GRIDS.history.columns[0].min);
      cols.drag(0, 9999);
      expect(cols.widths()[0]).toBe(GRIDS.history.columns[0].max);
    });

    it('saves nothing for a drag that changed nothing, and ignores moves with no drag begun', () => {
      const { cols, saved } = make();
      cols.drag(0, 50);
      expect(cols.widths()).toEqual([100, 60, 160]);
      cols.begin(0);
      cols.drag(0, 0);
      cols.end();
      expect(saved.length).toBe(0);
    });

    it('ignores a drag distance that is not a number, and a drag on a column that is not shown', () => {
      const { cols } = make();
      cols.begin(0);
      cols.drag(0, NaN);
      cols.drag(7, 40);
      cols.drag(-1, 40);
      cols.drag(1.5, 40);
      expect(cols.widths()).toEqual([100, 60, 160]);
    });

    it('nudges by keys and stops at the limits', () => {
      const { cols, saved } = make();
      cols.nudge(1, 8);
      expect(saved.at(-1)?.widths['modality']).toBe(68);
      cols.nudge(1, -9999);
      expect(cols.widths()[1]).toBe(GRIDS.history.columns[1].min);
      const n = saved.length;
      cols.nudge(1, -8); // already at the minimum: nothing to save
      expect(saved.length).toBe(n);
      cols.nudge(9, 8);
      cols.nudge(0, NaN);
      expect(saved.length).toBe(n);
    });

    it('fits one column to its content and all the visible ones', () => {
      const { cols } = make();
      cols.fit(2, ['x'.repeat(30)], measure);
      expect(cols.widths()[2]).toBe(210 + FIT_PADDING);
      cols.fitAll((i) => ['x'.repeat(10 * (i + 1))], measure);
      expect(cols.widths()).toEqual(GRIDS.history.columns.map((c, i) => clampWidth(c, 70 * (i + 1) + FIT_PADDING)));
    });

    it('fits only what is shown and leaves a hidden column\'s width alone', () => {
      const { cols } = make({ columns: ['patientName'], widths: { images: 99 } }, 'exams');
      cols.fitAll(() => ['x'.repeat(10)], measure);
      expect(cols.layout().widths['images']).toBe(99);
      expect(cols.widths()).toEqual([clampWidth(widthOf('exams', 'patientName'), 70 + FIT_PADDING)]);
    });

    it('changes which columns are shown and saves it', () => {
      const { cols, saved } = make(undefined, 'exams');
      cols.setColumns(['modality', 'patientId', 'priority']);
      expect(cols.columns()).toEqual(['modality', 'patientId', 'priority']);
      expect(saved.length).toBe(1);
      cols.setColumns(['modality', 'patientId', 'priority']);
      expect(saved.length).toBe(1);
      cols.setColumns([]);
      cols.setColumns(['nope']);
      expect(cols.columns()).toEqual(['modality', 'patientId', 'priority']);
    });

    it('resets the columns, their order and their widths', () => {
      const { cols } = make({ columns: ['description'], widths: { description: 400 } });
      cols.reset();
      expect(cols.layout()).toEqual(defaultLayout('history'));
    });

    it('exposes a template and a minimum width that follow the layout', () => {
      const { cols } = make([90, 70, 200]);
      expect(cols.template()).toBe('20px 90px 70px 200px minmax(0, 1fr)');
      expect(cols.minWidth()).toBe(380);
      cols.setColumns(['description']);
      expect(cols.template()).toBe('20px 200px minmax(0, 1fr)');
    });
  });
});
