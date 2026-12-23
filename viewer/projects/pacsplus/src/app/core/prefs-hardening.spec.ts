import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PpAuthService } from './auth/pp-auth.service';
import { PrefsService } from './prefs.service';
import { DEFAULT_PREFS, LEGACY_HANGING_JSONS } from './prefs.defaults';

/** What a hand-edited or corrupted preferences entry may do. */
describe('PrefsService stored values', () => {
  const user = signal<{ username: string; roles: string[] } | null>({ username: 'reader2', roles: [] });

  function load(stored: unknown) {
    localStorage.setItem('pp.prefs.reader2', JSON.stringify(stored));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: PpAuthService, useValue: { user } }] });
    const prefs = TestBed.inject(PrefsService);
    TestBed.flushEffects();
    return prefs.prefs();
  }

  beforeEach(() => localStorage.clear());

  it('keeps valid values', () => {
    const p = load({ idleMinutes: 30, wheelForward: false, realSizePitchMm: 0.28 });
    expect([p.idleMinutes, p.wheelForward, p.realSizePitchMm]).toEqual([30, false, 0.28]);
  });

  it('cannot be used to switch the idle sign-out off', () => {
    expect(load({ idleMinutes: 'never' }).idleMinutes).toBe(15);
    expect(load({ idleMinutes: null }).idleMinutes).toBe(15);
    expect(load({ idleMinutes: 99999 }).idleMinutes).toBe(120);
    expect(load({ idleMinutes: -1 }).idleMinutes).toBe(1);
  });

  it('drops a pixel size that would break Real Size and a wheel setting that is not a boolean', () => {
    const p = load({ realSizePitchMm: -3, wheelForward: 'yes' });
    expect(p.realSizePitchMm).toBeNull();
    expect(p.wheelForward).toBeTrue();
  });

  it('keeps background loading on unless it was switched off with a real boolean', () => {
    expect(load({}).prefetch).toBeTrue();
    expect(load({ prefetch: false }).prefetch).toBeFalse();
    for (const bad of ['no', 0, null, 'false', {}]) expect(load({ prefetch: bad }).prefetch).withContext(String(bad)).toBeTrue();
  });

  it('keeps the Batch Import sub-folder choice only when it is a real boolean', () => {
    expect(load({ importRecursive: false }).importRecursive).toBeFalse();
    expect(load({ importRecursive: true }).importRecursive).toBeTrue();
    expect(load({}).importRecursive).toBeUndefined();
    for (const bad of ['no', 0, null, {}]) expect(load({ importRecursive: bad }).importRecursive).withContext(String(bad)).toBeUndefined();
  });

  it('keeps a known 3D quality and drops anything else', () => {
    expect(load({ vrQuality: 'ultra' }).vrQuality).toBe('ultra');
    for (const bad of ['max', '', null, 3, { a: 1 }, '<b>x</b>']) expect(load({ vrQuality: bad }).vrQuality).withContext(String(bad)).toBeUndefined();
  });

  it('keeps a known MPR layout and drops anything else', () => {
    expect(load({ mprLayout: 'three-d' }).mprLayout).toBe('three-d');
    for (const bad of ['four_up', '', 'x; color:red', null, 1, [], '__proto__']) expect(load({ mprLayout: bad }).mprLayout).withContext(String(bad)).toBeUndefined();
  });

  describe('worklist columns', () => {
    it('reads a layout from the first stored format (a list of widths) without losing the widths', () => {
      const p = load({ gridColumns: { history: [90, 70, 200] } });
      expect(p.gridColumns?.history?.columns).toEqual(['patientId', 'modality', 'description']);
      expect(p.gridColumns?.history?.widths).toEqual({ patientId: 90, modality: 70, description: 200 });
    });
    it('keeps the chosen columns and their order, and drops what is not a column', () => {
      const p = load({ gridColumns: { exams: { columns: ['modality', 'evil', 'patientId', 'modality'], widths: { modality: 99999, evil: 5 } } } });
      expect(p.gridColumns?.exams?.columns).toEqual(['modality', 'patientId']);
      expect(p.gridColumns?.exams?.widths['modality']).toBe(140);
      expect(Object.keys(p.gridColumns?.exams?.widths ?? {})).not.toContain('evil');
    });
    it('drops unknown tables and junk', () => {
      expect(load({ gridColumns: { evil: { columns: ['a'] }, exams: 'x' } }).gridColumns).toEqual({});
      expect(load({ gridColumns: 'x' }).gridColumns).toEqual({});
    });
  });

  describe('hanging presets', () => {
    const first = (p: ReturnType<typeof load>, modality: string) => p.hanging.find((h) => h.modality === modality)?.rows[0];
    const grid = { seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 };

    it('open CT and MR in a 2x2 grid by default', () => {
      expect(first(load({}), 'MR')).toEqual(grid);
      expect(first(load({}), 'CT')).toEqual(grid);
      expect(first(load({}), 'DX')?.seriesRows).toBe(1);
    });

    it('move presets that were never edited, from every earlier release, to the new defaults', () => {
      for (const legacy of LEGACY_HANGING_JSONS) {
        const p = load({ hanging: JSON.parse(legacy) });
        expect(p.hanging).toEqual(DEFAULT_PREFS.hanging);
        expect(first(p, 'CT')).toEqual(grid);
      }
    });

    it('keep presets the user changed', () => {
      const mine = [{ modality: 'CT', rows: [{ seriesRows: 1, seriesCols: 3, imageRows: 1, imageCols: 1 }] }];
      expect(load({ hanging: mine }).hanging).toEqual(mine);
      const edited = JSON.parse(LEGACY_HANGING_JSONS[1]);
      edited[0].rows[0].seriesCols = 3;
      expect(load({ hanging: edited }).hanging).toEqual(edited);
    });
  });

  it('falls back to the defaults when the entry is not even JSON', () => {
    localStorage.setItem('pp.prefs.reader2', '{not json');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: PpAuthService, useValue: { user } }] });
    const prefs = TestBed.inject(PrefsService);
    TestBed.flushEffects();
    expect(prefs.prefs().idleMinutes).toBe(15);
  });
});
