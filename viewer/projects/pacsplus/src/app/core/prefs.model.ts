import type { Lang } from './i18n/translate';
import type { VrQuality } from '../viewer/mpr/vr-quality';
import type { MprLayoutId } from '../viewer/mpr/mpr-layout';
import type { GridLayouts } from '../worklist/grid-columns';
import type { WorklistConfig } from '../worklist/worklist-config';

/** Per-user viewer preferences. None of this is patient data; it is stored locally per username. */

export interface WlPreset {
  id: string;
  name: string;
  /** DICOM modality code this preset applies to, or '*' for any. */
  modality: string;
  center: number;
  width: number;
}

export interface LutPreset {
  id: string;
  name: string;
  /** Cornerstone colormap name; 'gray' means the plain grayscale LUT. */
  colormap: string;
  invert: boolean;
}

export interface SharpenPreset {
  id: string;
  name: string;
  /** 0 (off) … 1 (strongest). */
  amount: number;
}

export interface HangingRow {
  seriesRows: number;
  seriesCols: number;
  imageRows: number;
  imageCols: number;
}

export interface HangingPreset {
  modality: string;
  /** Ordered; the first row is applied when an exam opens, PageUp/PageDown cycle the rest. */
  rows: HangingRow[];
}

export interface MacroStep {
  cmd: string;
  arg?: string | number | boolean;
}

export interface Macro {
  id: string;
  name: string;
  steps: MacroStep[];
}

export interface CalibrationPreset {
  id: string;
  name: string;
  /** Known physical length in millimetres of the calibration object. */
  lengthMm: number;
}

export interface OverlayPrefs {
  dicomOverlay: boolean;
  annotations: boolean;
  ruler: boolean;
  zoomScale: boolean;
  keyImages: boolean;
  caption: boolean;
  examListBar: boolean;
  toolbar: boolean;
  statusBar: boolean;
}

export interface Prefs {
  idleMinutes: number;
  wl: WlPreset[];
  lut: LutPreset[];
  sharpen: SharpenPreset[];
  hanging: HangingPreset[];
  macros: Macro[];
  calibration: CalibrationPreset[];
  /** Tool ids shown in the left toolbox, in order. */
  toolbar: string[];
  overlay: OverlayPrefs;
  /** Physical size of one screen pixel in millimetres (for Real Size display); null = not set up. */
  realSizePitchMm: number | null;
  /** Scroll direction: true = wheel down goes to the next image. */
  wheelForward: boolean;
  /** Load the rest of the series on screen in the background, so scrolling and MPR / 3D find it ready. */
  prefetch: boolean;
  /** What the worklist shows and what Enter and a double click do. Always passed through `sanitizeWorklistConfig`. */
  worklistConfig?: WorklistConfig;
  /** Batch Import: also take the files in sub-folders. Unset until the user saves their choice there (then on). */
  importRecursive?: boolean;
  /** Arrangement of the MPR window's views; unset = four-up. Always checked with `isMprLayout`. */
  mprLayout?: MprLayoutId;
  /** Sharpness of the MPR 3D view; unset = the default. Always checked with `isVrQuality`. */
  vrQuality?: VrQuality;
  /** Interface language; unset until the user picks one, which keeps the language chosen on the sign-in screen (English by default). */
  language?: Lang;
  /** Order of the worklist's movable sections; unset = the default order. Always passed through `sanitizeSectionOrder`. */
  worklistOrder?: string[];
  /** Pane sizes and folded sections of the worklist. Always passed through `sanitizeLayout`. */
  worklistLayout?: { histWidth?: number; sideWidth?: number; gridShare?: number; collapsed?: string[] };
  /** Visible columns, their order and widths (px) of the worklist's tables. Always passed through `sanitizeGridColumns`. */
  gridColumns?: GridLayouts;
  /** Width in px of the viewer's exam-list panel. Always passed through `sanitizeExamListWidth`. */
  viewerExamWidth?: number;
}
