import { DEFAULT_MPR_LAYOUT, MPR_LAYOUTS, isMprLayout, mprLayout, shownPanes, templateAreas } from './mpr-layout';
import { EN } from '../../core/i18n/en';
import { SW } from '../../core/i18n/sw';

describe('MPR layouts', () => {
  it('has unique ids and starts with the four-up default', () => {
    const ids = MPR_LAYOUTS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[0]).toBe(DEFAULT_MPR_LAYOUT);
    expect(ids.length).toBe(8);
  });

  it('describes a well-formed grid for every layout', () => {
    for (const l of MPR_LAYOUTS) {
      const cols = l.columns.split(' ').length;
      const rows = l.rows.split(' ').length;
      expect(l.areas.length).withContext(l.id).toBe(rows);
      for (const r of l.areas) expect(r.length).withContext(l.id).toBe(cols);
    }
  });

  it('keeps every pane that a layout names in one rectangle (a named area must be a rectangle or the CSS is dropped)', () => {
    for (const l of MPR_LAYOUTS) {
      for (const pane of shownPanes(l)) {
        const cells: [number, number][] = [];
        l.areas.forEach((row, r) => row.forEach((p, c) => { if (p === pane) cells.push([r, c]); }));
        const rs = cells.map((x) => x[0]), cs = cells.map((x) => x[1]);
        const area = (Math.max(...rs) - Math.min(...rs) + 1) * (Math.max(...cs) - Math.min(...cs) + 1);
        expect(cells.length).withContext(`${l.id}/${pane}`).toBe(area);
      }
    }
  });

  it('builds the template for grid-template-areas', () => {
    expect(templateAreas(mprLayout('four-up'))).toBe('"axial coronal" "sagittal volume"');
    expect(templateAreas(mprLayout('conventional'))).toBe('"axial coronal" "axial sagittal" "axial volume"');
  });

  it('shows all four panes in the multi-view layouts and one in the single ones', () => {
    for (const id of ['four-up', 'conventional', 'conventional-3d'] as const) expect(shownPanes(mprLayout(id)).size).withContext(id).toBe(4);
    expect([...shownPanes(mprLayout('three-up'))].sort()).toEqual(['axial', 'coronal', 'sagittal']);
    expect([...shownPanes(mprLayout('three-d'))]).toEqual(['volume']);
    expect([...shownPanes(mprLayout('coronal'))]).toEqual(['coronal']);
  });

  it('only ever picks one of its own tables', () => {
    expect(isMprLayout('three-d')).toBeTrue();
    for (const bad of ['', 'x; background:url(//evil)', '__proto__', 'FOUR-UP', null, undefined, 4, {}]) {
      expect(isMprLayout(bad)).withContext(String(bad)).toBeFalse();
      expect(mprLayout(bad).id).toBe(DEFAULT_MPR_LAYOUT);
    }
  });

  it('has a label in English and Swahili for each layout', () => {
    for (const l of MPR_LAYOUTS) {
      expect(EN[l.label]).withContext(l.id).toBeTruthy();
      expect(SW[l.label]).withContext(l.id).toBeTruthy();
    }
  });
});
