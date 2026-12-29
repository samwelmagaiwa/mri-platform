import { TestBed } from '@angular/core/testing';
import { cache } from '@cornerstonejs/core';
import { PpAuthService } from '../core/auth/pp-auth.service';
import { I18nService } from '../core/i18n/i18n.service';
import { PrefsService } from '../core/prefs.service';
import { LayoutSpec } from './layout';
import { ViewerEngine } from './viewer-engine';

/** Window level each viewport's own image asks for. */
const OWN = { v0_0: -600, v1_0: 40, v2_0: 50, v3_0: 8000 };
const FOUR: LayoutSpec = { seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 };
const DRAGGED = -2380;

/** A 2 x 2 viewer whose viewports all hold a window dragged far from their own. */
function viewer(empty: string[] = [], layout = FOUR, OWN_WINDOWS: Record<string, number> = OWN) {
  TestBed.configureTestingModule({
    providers: [
      ViewerEngine,
      { provide: PrefsService, useValue: { prefs: () => ({ prefetch: true }) } },
      { provide: PpAuthService, useValue: {} },
      { provide: I18nService, useValue: { t: (k: string) => k } },
    ],
  });
  const engine = TestBed.inject(ViewerEngine);
  engine.layout.set(layout);
  const level: Record<string, number> = Object.fromEntries(Object.keys(OWN_WINDOWS).map((id) => [id, DRAGGED]));
  const cameraReset: string[] = [];
  // As Cornerstone does, every window change is announced, and the engine shares it according to the W/L tool.
  const announce = (id: string) => (engine as unknown as { propagateVoi(id: string, ev: CustomEvent): void })
    .propagateVoi(id, new CustomEvent('voi', { detail: { range: { lower: level[id], upper: level[id] + 1 } } }));
  const viewports = Object.fromEntries(Object.entries(OWN_WINDOWS).map(([id, own]) => [id, {
    getCurrentImageId: () => (empty.includes(id) ? undefined : id),
    getProperties: () => ({ invert: false }),
    resetProperties: () => {
      if (empty.includes(id)) throw new Error('nothing to reset');
      level[id] = own;
      announce(id);
    },
    setProperties: (p: { voiRange?: { lower: number } }) => {
      if (!p.voiRange) return;
      level[id] = p.voiRange.lower;
      announce(id);
    },
    resetCamera: () => cameraReset.push(id),
    render: () => undefined,
  }]));
  (engine as unknown as { re: unknown }).re = { getViewport: (id: string) => viewports[id] };
  /** A window dragged by hand on one viewport: the pointer is down on it while the window changes. */
  const drag = (id: string, to: number) => {
    (engine as unknown as { heldTile: string | null }).heldTile = id;
    viewports[id].setProperties({ voiRange: { lower: to } });
    (engine as unknown as { heldTile: string | null }).heldTile = null;
  };
  return { engine, level, cameraReset, drag };
}

describe('ViewerEngine reset', () => {
  for (const [name, reset] of [['Reset', (e: ViewerEngine) => e.resetView()], ['Reset W/L', (e: ViewerEngine) => e.resetWl()]] as const) {
    it(`${name} under W/L (all) gives every viewport its own window back`, () => {
      const { engine, level } = viewer();
      engine.wlScope.set('all');
      reset(engine);
      expect(level).toEqual(OWN);
    });

    it(`${name} under W/L (single image) leaves the other viewports alone`, () => {
      const { engine, level } = viewer();
      engine.activeTile.set('v1_0');
      reset(engine);
      expect(level).toEqual({ v0_0: DRAGGED, v1_0: 40, v2_0: DRAGGED, v3_0: DRAGGED });
    });
  }

  it('also returns zoom, pan and flips in every viewport it reaches', () => {
    const { engine, cameraReset } = viewer();
    engine.wlScope.set('all');
    engine.resetView();
    expect(cameraReset).toEqual(['v0_0', 'v1_0', 'v2_0', 'v3_0']);
  });

  it('passes over an empty viewport and still resets the rest', () => {
    const { engine, level } = viewer(['v1_0']);
    engine.wlScope.set('all');
    engine.resetView();
    expect(level).toEqual({ ...OWN, v1_0: DRAGGED });
  });

});

describe('ViewerEngine window sharing', () => {
  /** An image whose automatic window starts at \`low\`. */
  const imageFrom = (low: number) => ({ getPixelData: () => [low, low + 100], minPixelValue: low, maxPixelValue: low + 100 });
  const stubImages = (own: Record<string, number> = OWN) => spyOn(cache, 'getImage').and.callFake(((id: string) => imageFrom(own[id])) as never);

  it('copies a dragged window to every viewport under W/L (all)', () => {
    const { engine, level, drag } = viewer();
    engine.wlScope.set('all');
    drag('v1_0', 7);
    expect(Object.values(level)).toEqual([7, 7, 7, 7]);
  });

  it('keeps a dragged window on its own viewport under W/L (single image)', () => {
    const { level, drag } = viewer();
    drag('v1_0', 7);
    expect(level).toEqual({ v0_0: DRAGGED, v1_0: 7, v2_0: DRAGGED, v3_0: DRAGGED });
  });

  it('gives every series its own automatic window under W/L (all)', () => {
    stubImages();
    const { engine, level } = viewer();
    engine.wlScope.set('all');
    engine.autoWl();
    expect(level).toEqual(OWN);
  });

  it('gives the images of one series one automatic window, taken from the active image', () => {
    // two series side by side, each shown as two images
    const slices = { v0_0: -600, v0_1: -500, v1_0: 40, v1_1: 90 };
    stubImages(slices);
    const { engine, level } = viewer([], { seriesRows: 1, seriesCols: 2, imageRows: 1, imageCols: 2 }, slices);
    engine.wlScope.set('all');
    engine.activeTile.set('v0_1');
    engine.autoWl();
    expect(level).toEqual({ v0_0: -500, v0_1: -500, v1_0: 40, v1_1: 40 });
  });

  for (const [what, extra, low] of [
    ['pixels the loader has already rescaled', { preScale: { scaled: true } }, -1000],
    ['pixels as stored in the file', {}, -2024],
  ] as const) {
    it(`computes the automatic window from ${what}, rescaling once at most`, () => {
      spyOn(cache, 'getImage').and.returnValue({ ...imageFrom(-1000), slope: 1, intercept: -1024, ...extra } as never);
      const { engine, level } = viewer();
      engine.autoWl();
      expect(level['v0_0']).toBe(low);
    });
  }

  it('leaves a command on the viewports it names, whatever the W/L tool is', () => {
    // as "Chest CT" does: lung on one viewport, mediastinum on the next
    const { engine, level } = viewer();
    engine.wlScope.set('all');
    engine.setWindow(-600, 1500);
    engine.activeTile.set('v1_0');
    engine.setWindow(50, 350);
    expect(level).toEqual({ v0_0: -1350, v1_0: -125, v2_0: DRAGGED, v3_0: DRAGGED });
  });

  it('applies a preset to all viewports under W/L (all)', () => {
    const { engine, level } = viewer();
    engine.wlScope.set('all');
    engine.applyWlPreset({ id: 'p', name: 'p', modality: 'CT', center: 100, width: 200 });
    expect(Object.values(level)).toEqual([0, 0, 0, 0]);
  });
});
