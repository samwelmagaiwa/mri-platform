import { SINGLE, LayoutSpec, fitGrid } from './layout';
import { ViewExam, ViewSeries } from './exam.model';
import { overlayCandidates } from './mpr/fusion';

/**
 * The layout an exam opens in, chosen by modality and body part — the same rules as the MNH OHIF
 * hanging protocols (`infra/ohif/extensions/mnh/src/hangingProtocols.js`) so a study looks alike in the
 * web viewer and on the desktop.
 *
 * OHIF scores the protocols against the study and falls back to its built-in `default` (one viewport).
 * Here that fallback is `null`: the caller uses the user's own hanging presets, which default to 1×1.
 *
 * Differences from OHIF:
 *  - CT and MR open in a 2×2 grid of series (the hospital's standard) that shrinks to the series there are, the
 *    series the protocol picks first (lung / axial) and the study's other series after it. OHIF's chest CT shows axial / sagittal / coronal / 3D instead;
 *    the reformatted views are the MPR window here;
 *  - PET/CT: OHIF shows CT | fusion | PET; here CT | PET side by side (the stacks cannot blend two series). The fused
 *    view is the MPR / 3D window, which `Opening.fusion` tells the caller is available for this pair.
 * Priors are not looked up automatically, as in OHIF, where a prior appears only when it is in the URL.
 */

export interface OpeningSlot { series: ViewSeries; first: number }

export interface Opening {
  protocol: 'pet-ct' | 'chest-ct' | 'brain' | 'xray' | 'mammo' | 'cine';
  layout: LayoutSpec;
  slots: OpeningSlot[];
  /** Apply the lung window to the first slot. */
  lungWindow: boolean;
  /** PET/CT only: the opening CT and PET share a frame of reference, so they can be fused in MPR / 3D. */
  fusion?: boolean;
}

export const CHEST = /chest|thorax|thoracic|lung|pulmo/i;
export const BRAIN = /brain|head|cranial|cranium|skull|neuro/i;
const LUNG_SERIES = /lung|pulmo/i;
const AXIAL = /(^|[^a-z])(ax|axial|tra|transverse)([^a-z]|$)/i;

const ROW2: LayoutSpec = { seriesRows: 1, seriesCols: 2, imageRows: 1, imageCols: 1 };
const GRID2X2: LayoutSpec = { seriesRows: 2, seriesCols: 2, imageRows: 1, imageCols: 1 };

/** Screening order of a mammogram view: the CC pair, then the MLO pair, right breast first in each (RCC LCC RMLO LMLO). */
function mammoRank(description: string): number {
  const side = /(^|[^a-z])r(t|ight)?([^a-z]|$)/i.test(description) ? 0 : /(^|[^a-z])l(t|eft)?([^a-z]|$)/i.test(description) ? 1 : 0.5;
  const view = /mlo|oblique/i.test(description) ? 2 : /(^|[^a-z])cc([^a-z]|$)|cranio/i.test(description) ? 0 : 4;
  return view + side;
}

function modalitiesOf(exam: ViewExam): Set<string> {
  const out = new Set<string>();
  for (const m of exam.modality.split(/[\\/,\s]+/)) if (m) out.add(m.toUpperCase());
  for (const s of exam.series) if (s.modality) out.add(s.modality.toUpperCase());
  return out;
}

const withImages = (exam: ViewExam, ...modalities: string[]): ViewSeries[] =>
  exam.series.filter((s) => s.images.length > 0 && modalities.includes(s.modality.toUpperCase()));

/**
 * The opening of a CT / MR exam: the chosen series first, then the others in study order, in a 2×2 grid that shrinks
 * to the series there are (at most four): one series fills the stage, two sit side by side.
 */
function gridOpening(exam: ViewExam, key: ViewSeries, modalities: string[]): Pick<Opening, 'layout' | 'slots'> {
  const others = withImages(exam, ...modalities).filter((s) => s !== key);
  const slots = [key, ...others].slice(0, 4).map((series) => ({ series, first: middle(series) }));
  return { layout: fitGrid(GRID2X2, slots.length), slots };
}

/** The series with the most images (the volume, not a scout), keeping the study order on ties. */
function largest(list: ViewSeries[]): ViewSeries | undefined {
  return list.reduce<ViewSeries | undefined>((best, s) => (!best || s.images.length > best.images.length ? s : best), undefined);
}

const middle = (s: ViewSeries): number => Math.floor(s.images.length / 2);

/** Chooses the opening arrangement of a single exam, or `null` when no protocol applies. */
export function chooseOpening(exam: ViewExam): Opening | null {
  const mods = modalitiesOf(exam);
  const text = exam.description ?? '';

  if (mods.has('PT') && mods.has('CT')) {
    const ct = largest(withImages(exam, 'CT'));
    const pets = withImages(exam, 'PT');
    // A PET that can be fused onto the CT (same frame of reference) is preferred to one that cannot.
    const fusable = ct ? overlayCandidates(ct, pets)[0] : undefined;
    const pet = fusable ?? largest(pets.filter((s) => !/uncorrected/i.test(s.description))) ?? largest(pets);
    if (ct && pet) {
      return { protocol: 'pet-ct', layout: ROW2, slots: [{ series: ct, first: middle(ct) }, { series: pet, first: middle(pet) }], lungWindow: false, fusion: !!fusable };
    }
  }

  if (mods.has('CT') && CHEST.test(text)) {
    const cts = withImages(exam, 'CT');
    const s = largest(cts.filter((x) => LUNG_SERIES.test(x.description))) ?? largest(cts);
    if (s) return { protocol: 'chest-ct', ...gridOpening(exam, s, ['CT']), lungWindow: true };
  }

  if ((mods.has('CT') || mods.has('MR')) && BRAIN.test(text)) {
    const list = withImages(exam, 'CT', 'MR');
    const s = largest(list.filter((x) => AXIAL.test(x.description))) ?? largest(list);
    if (s) return { protocol: 'brain', ...gridOpening(exam, s, ['CT', 'MR']), lungWindow: false };
  }

  if (mods.has('CR') || mods.has('DX')) {
    const views = withImages(exam, 'CR', 'DX');
    if (views.length >= 2) return { protocol: 'xray', layout: ROW2, slots: views.slice(0, 2).map((series) => ({ series, first: 0 })), lungWindow: false };
    if (views.length === 1) return { protocol: 'xray', layout: SINGLE, slots: [{ series: views[0], first: 0 }], lungWindow: false };
  }

  if (mods.has('MG')) {
    // Standard mammography hanging: the four screening views in one 2x2 grid, so left and right can be compared at a glance.
    const views = withImages(exam, 'MG').sort((a, b) => mammoRank(a.description) - mammoRank(b.description)).slice(0, 4);
    if (views.length >= 3) return { protocol: 'mammo', layout: GRID2X2, slots: views.map((series) => ({ series, first: 0 })), lungWindow: false };
    if (views.length === 2) return { protocol: 'mammo', layout: ROW2, slots: views.map((series) => ({ series, first: 0 })), lungWindow: false };
    if (views.length === 1) return { protocol: 'mammo', layout: SINGLE, slots: [{ series: views[0], first: 0 }], lungWindow: false };
  }

  if (mods.has('US') || mods.has('XA') || mods.has('IVUS')) {
    const s = largest(withImages(exam, 'US', 'XA', 'IVUS'));
    if (s) return { protocol: 'cine', layout: SINGLE, slots: [{ series: s, first: 0 }], lungWindow: false };
  }

  return null;
}
