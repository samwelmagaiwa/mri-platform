import { BRAIN, CHEST } from '../hanging-protocol';

/** Which window presets belong to the exam on screen, so that a brain window is not the first thing offered on a chest. */
export type BodyRegion = 'head' | 'chest' | 'abdomen' | 'spine' | 'angio';

const REGION_TEXT: readonly (readonly [BodyRegion, RegExp])[] = [
  ['head', BRAIN],
  ['chest', CHEST],
  ['abdomen', /abd|pelvi|liver|hepat|renal|kidney|pancrea|urogra/i],
  ['spine', /spine|spinal|lumbar|vertebr/i],
  ['angio', /angio|(^|[^a-z])cta([^a-z]|$)/i],
];

/** Body regions a preset is made for, by its name. A name that says nothing (the user's own preset) suits every exam. */
const PRESET_REGIONS: readonly (readonly [RegExp, readonly BodyRegion[]])[] = [
  [/brain|subdural|stroke/i, ['head']],
  [/lung|mediastin/i, ['chest']],
  [/abdom|liver/i, ['abdomen']],
  [/spine/i, ['spine']],
  [/angio/i, ['angio']],
  [/bone/i, ['head', 'chest', 'abdomen', 'spine']],
];

/** The regions named by the exam and series descriptions and the DICOM body part. */
export function bodyRegions(...texts: readonly string[]): ReadonlySet<BodyRegion> {
  const all = texts.join(' ');
  return new Set(REGION_TEXT.filter(([, re]) => re.test(all)).map(([region]) => region));
}

export interface WindowGroups<T> {
  /** Presets for the exam on screen, in the user's order. */
  suggested: T[];
  /** Every other preset: listed below, never hidden. */
  other: T[];
}

export function groupWindows<T extends { name: string }>(presets: readonly T[], regions: ReadonlySet<BodyRegion>): WindowGroups<T> {
  const groups: WindowGroups<T> = { suggested: [], other: [] };
  for (const p of presets) {
    const made = PRESET_REGIONS.find(([re]) => re.test(p.name))?.[1];
    const fits = !regions.size || !made || made.some((r) => regions.has(r));
    groups[fits ? 'suggested' : 'other'].push(p);
  }
  // A description that matches no preset at all would leave the first group empty: show one plain list instead.
  return groups.suggested.length ? groups : { suggested: groups.other, other: [] };
}
