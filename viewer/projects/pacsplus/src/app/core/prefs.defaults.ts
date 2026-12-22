import { Prefs } from './prefs.model';

/** Default toolbox, in the order of the reference client's tool palette. */
export const DEFAULT_TOOLBAR = [
  'arrow', 'zoom', 'magnify', 'pan', 'wl', 'wl-series', 'wl-all', 'auto-wl',
  'invert', 'flip-h', 'flip-v', 'rotate-cw', 'rotate-ccw',
  'measure', 'angle', 'cobb', 'rect-roi', 'ellipse-roi', 'probe',
  'annotation', 'arrow-line', 'freehand', 'scout', 'key-image',
  'reset', 'real-size',
];

export const DEFAULT_PREFS: Prefs = {
  idleMinutes: 15,
  wl: [
    { id: 'wl-brain', name: 'Brain', modality: 'CT', center: 40, width: 80 },
    { id: 'wl-subdural', name: 'Subdural', modality: 'CT', center: 75, width: 215 },
    { id: 'wl-stroke', name: 'Stroke', modality: 'CT', center: 40, width: 40 },
    { id: 'wl-lung', name: 'Lung', modality: 'CT', center: -600, width: 1500 },
    { id: 'wl-mediastinum', name: 'Mediastinum', modality: 'CT', center: 50, width: 350 },
    { id: 'wl-abdomen', name: 'Abdomen', modality: 'CT', center: 60, width: 400 },
    { id: 'wl-liver', name: 'Liver', modality: 'CT', center: 60, width: 150 },
    { id: 'wl-spine', name: 'Spine soft tissue', modality: 'CT', center: 50, width: 350 },
    { id: 'wl-bone', name: 'Bone', modality: 'CT', center: 400, width: 1800 },
    { id: 'wl-angio', name: 'Angiography', modality: 'CT', center: 300, width: 600 },
  ],
  lut: [
    { id: 'lut-gray', name: 'Grayscale', colormap: 'gray', invert: false },
    { id: 'lut-inverse', name: 'Inverse grayscale', colormap: 'gray', invert: true },
    { id: 'lut-hot', name: 'Hot iron', colormap: '2hot', invert: false },
    { id: 'lut-jet', name: 'Jet', colormap: 'jet', invert: false },
    { id: 'lut-hsv', name: 'Rainbow (HSV)', colormap: 'hsv', invert: false },
  ],
  sharpen: [
    { id: 'sh-mild', name: 'Mild sharpen', amount: 0.3 },
    { id: 'sh-unsharp', name: 'Unsharp', amount: 0.7 },
  ],
  // The fallback when no hanging protocol applies (see viewer/hanging-protocol.ts): CT and MR open in a 2×2 grid of
  // series, the other rows are what the "next layout" command cycles through; everything else opens in one viewport.
  hanging: [
    { modality: 'MR', rows: [{ seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 }, { seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
    { modality: 'CT', rows: [{ seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 }, { seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }, { seriesRows: 1, seriesCols: 2, imageRows: 1, imageCols: 1 }] },
    { modality: 'DX', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
    { modality: 'CR', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
    { modality: 'US', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
  ],
  macros: [],
  calibration: [
    { id: 'cal-coin', name: 'Coin (24 mm)', lengthMm: 24 },
    { id: 'cal-ruler', name: 'Ruler 100 mm', lengthMm: 100 },
  ],
  toolbar: DEFAULT_TOOLBAR,
  overlay: {
    dicomOverlay: true, annotations: true, ruler: true, zoomScale: false,
    keyImages: true, caption: true, examListBar: true, toolbar: true, statusBar: true,
  },
  realSizePitchMm: null,
  wheelForward: true,
  prefetch: true,
};

/**
 * The hanging presets of earlier releases, to recognise stored preferences that were never customised and move them
 * to the current defaults. A preset the user edited matches none of these and is kept as it is.
 */
export const LEGACY_HANGING_JSONS: readonly string[] = [
  // First release.
  JSON.stringify([
    { modality: 'MR', rows: [{ seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 }] },
    { modality: 'CT', rows: [{ seriesRows: 1, seriesCols: 2, imageRows: 1, imageCols: 1 }] },
    { modality: 'DX', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
    { modality: 'CR', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
    { modality: 'US', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 3, imageCols: 3 }] },
  ]),
  // Before CT and MR opened in 2×2: one viewport first.
  JSON.stringify([
    { modality: 'MR', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }, { seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 }] },
    { modality: 'CT', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }, { seriesRows: 1, seriesCols: 2, imageRows: 1, imageCols: 1 }] },
    { modality: 'DX', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
    { modality: 'CR', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
    { modality: 'US', rows: [{ seriesRows: 1, seriesCols: 1, imageRows: 1, imageCols: 1 }] },
  ]),
];
