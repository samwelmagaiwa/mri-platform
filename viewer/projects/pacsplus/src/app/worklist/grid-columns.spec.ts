import { signal } from '@angular/core';
import {
  FIT_PADDING, GRIDS, GridColumns, GridId, clampWidth, defaultWidths, fitWidth, gridMinWidth, gridTemplate, sanitizeGridColumns, sanitizeWidths, withWidth,
} from './grid-columns';

const IDS = Object.keys(GRIDS) as GridId[];
const measure = (t: string) => t.length * 7;

describe('grid columns', () => {
  it('has sensible limits for every column', () => {
    for (const id of IDS) for (const c of GRIDS[id].columns) {
      expect(c.min).toBeGreaterThanOrEqual(20);
      expect(c.min).toBeLessThanOrEqual(c.def);
      expect(c.def).toBeLessThanOrEqual(c.max);
    }
  });

  describe('sanitizeWidths', () => {
    it('keeps stored widths of the right shape, inside each range', () => {
      const w = defaultWidths('exams').map((x) => x + 5);
      expect(sanitizeWidths('exams', w)).toEqual(GRIDS.exams.columns.map((c, i) => clampWidth(c, w[i])));
    });
    it('clamps out-of-range numbers and rounds fractions', () => {
      const w = sanitizeWidths('history', [1, 99999, 100.6]);
      expect(w).toEqual([GRIDS.history.columns[0].min, GRIDS.history.columns[1].max, 101]);
    });
    it('falls back to the defaults for anything that is not a list of the right length', () => {
      for (const bad of [undefined, null, 5, 'x', {}, [], [1, 2], [1, 2, 3, 4], { length: 3 }]) {
        expect(sanitizeWidths('history', bad)).withContext(JSON.stringify(bad)).toEqual(defaultWidths('history'));
      }
    });
    it('replaces entries that are not finite numbers with that column\'s default', () => {
      const d = defaultWidths('history');
      expect(sanitizeWidths('history', [NaN, 'wide', null])).toEqual(d);
      expect(sanitizeWidths('history', [Infinity, -Infinity, undefined])).toEqual(d);
      expect(sanitizeWidths('history', [90, 'wide', 200])).toEqual([90, d[1], 200]);
    });
  });

  describe('sanitizeGridColumns', () => {
    it('keeps known tables with the right number of columns and drops everything else', () => {
      const out = sanitizeGridColumns({ exams: defaultWidths('exams'), orders: [1, 2], history: 'x', evil: [1], __proto__: { exams: [1] } });
      expect(Object.keys(out)).toEqual(['exams']);
    });
    it('is empty for junk', () => {
      for (const bad of [undefined, null, 3, 'x', [], [1]]) expect(sanitizeGridColumns(bad)).toEqual({});
    });
  });

  describe('withWidth', () => {
    it('changes one column, in range, and leaves the input alone', () => {
      const w = defaultWidths('history');
      expect(withWidth('history', w, 1, 90)).toEqual([w[0], 90, w[2]]);
      expect(withWidth('history', w, 1, 5)).toEqual([w[0], GRIDS.history.columns[1].min, w[2]]);
      expect(withWidth('history', w, 1, 5000)[1]).toBe(GRIDS.history.columns[1].max);
      expect(w).toEqual(defaultWidths('history'));
    });
    it('ignores an index that is not a column', () => {
      const w = defaultWidths('history');
      for (const i of [-1, 3, 1.5, NaN]) expect(withWidth('history', w, i, 99)).toEqual(w);
    });
    it('treats a width that is not a number as the default', () => {
      expect(withWidth('history', defaultWidths('history'), 0, NaN)[0]).toBe(GRIDS.history.columns[0].def);
    });
  });

  describe('the CSS it produces', () => {
    it('is numbers and units only, with a flexible filler last', () => {
      for (const id of IDS) {
        const t = gridTemplate(id, defaultWidths(id));
        expect(t).toMatch(/^\d+px( \d+px)+ minmax\(0, 1fr\)$/);
        expect(t.split(' ').length).toBe(GRIDS[id].columns.length + 3);
      }
    });
    it('cannot be bent by hostile input', () => {
      const t = gridTemplate('history', ['red; background:url(x)', '1fr', {}] as never);
      expect(t).toMatch(/^\d+px( \d+px)+ minmax\(0, 1fr\)$/);
    });
    it('reports the width of the fixed part plus all columns as the minimum', () => {
      const w = defaultWidths('exams');
      expect(gridMinWidth('exams', w)).toBe(GRIDS.exams.lead + w.reduce((a, b) => a + b, 0));
    });
  });

  describe('fitWidth', () => {
    it('fits the widest text plus padding', () => {
      expect(fitWidth('exams', 1, ['AB', 'ABCDEFGHIJ', 'ABC'], measure)).toBe(70 + FIT_PADDING);
    });
    it('stays inside the column\'s range', () => {
      expect(fitWidth('exams', 1, ['x'], measure)).toBe(GRIDS.exams.columns[1].min);
      expect(fitWidth('exams', 1, ['x'.repeat(5000)], measure)).toBe(GRIDS.exams.columns[1].max);
    });
    it('ignores a measure that returns nonsense, and an unknown column', () => {
      expect(fitWidth('exams', 1, ['a', 'b'], () => NaN)).toBe(GRIDS.exams.columns[1].min);
      expect(fitWidth('exams', 99, ['a'], measure)).toBe(0);
    });
  });

  describe('GridColumns', () => {
    function make(initial: unknown = undefined) {
      const stored = signal<unknown>(initial);
      const saved: number[][] = [];
      const cols = new GridColumns('history', () => stored(), (w) => { saved.push(w); stored.set(w); });
      return { cols, saved, stored };
    }

    it('starts from the defaults, or from sane stored widths', () => {
      expect(make().cols.widths()).toEqual(defaultWidths('history'));
      expect(make([90, 70, 200]).cols.widths()).toEqual([90, 70, 200]);
      expect(make('junk').cols.widths()).toEqual(defaultWidths('history'));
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
      expect(saved).toEqual([[100, 60, 170]]);
      expect(cols.widths()[2]).toBe(170);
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
      expect(cols.widths()).toEqual(defaultWidths('history'));
      cols.begin(0);
      cols.drag(0, 0);
      cols.end();
      expect(saved.length).toBe(0);
    });

    it('ignores a drag distance that is not a number', () => {
      const { cols } = make();
      cols.begin(0);
      cols.drag(0, NaN);
      expect(cols.widths()).toEqual(defaultWidths('history'));
    });

    it('nudges by keys and stops at the limits', () => {
      const { cols, saved } = make();
      cols.nudge(1, 8);
      expect(saved.at(-1)).toEqual([100, 68, 160]);
      cols.nudge(1, -9999);
      expect(cols.widths()[1]).toBe(GRIDS.history.columns[1].min);
      const n = saved.length;
      cols.nudge(1, -8); // already at the minimum: nothing to save
      expect(saved.length).toBe(n);
    });

    it('fits one column to its content and all of them', () => {
      const { cols } = make();
      cols.fit(2, ['x'.repeat(30)], measure);
      expect(cols.widths()[2]).toBe(210 + FIT_PADDING);
      cols.fitAll((i) => ['x'.repeat(10 * (i + 1))], measure);
      expect(cols.widths()).toEqual(GRIDS.history.columns.map((c, i) => clampWidth(c, 70 * (i + 1) + FIT_PADDING)));
    });

    it('resets to the defaults', () => {
      const { cols } = make([90, 70, 200]);
      cols.reset();
      expect(cols.widths()).toEqual(defaultWidths('history'));
    });

    it('exposes a template and a minimum width that follow the widths', () => {
      const { cols } = make([90, 70, 200]);
      expect(cols.template()).toBe('20px 90px 70px 200px minmax(0, 1fr)');
      expect(cols.minWidth()).toBe(380);
    });
  });
});
