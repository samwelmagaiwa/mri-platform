import type { TranslationKey } from '../../core/i18n/en';

/** The four views of the MPR window. */
export type PaneId = 'axial' | 'coronal' | 'sagittal' | 'volume';

export type MprLayoutId = 'four-up' | 'conventional' | 'conventional-3d' | 'three-up' | 'three-d' | 'axial' | 'coronal' | 'sagittal';

/** A grid of named cells: each row lists the pane that fills each column (a pane repeated across cells spans them). */
export interface MprLayoutDef {
  id: MprLayoutId;
  label: TranslationKey;
  columns: string;
  rows: string;
  areas: readonly (readonly PaneId[])[];
}

export const DEFAULT_MPR_LAYOUT: MprLayoutId = 'four-up';

/** In menu order. Only these fixed tables ever reach the stylesheet: a stored or typed id picks one, it is never used as CSS. */
export const MPR_LAYOUTS: readonly MprLayoutDef[] = [
  { id: 'four-up', label: 'ml.fourUp', columns: '1fr 1fr', rows: '1fr 1fr', areas: [['axial', 'coronal'], ['sagittal', 'volume']] },
  { id: 'conventional', label: 'ml.conventional', columns: '2fr 1fr', rows: '1fr 1fr 1fr', areas: [['axial', 'coronal'], ['axial', 'sagittal'], ['axial', 'volume']] },
  { id: 'conventional-3d', label: 'ml.conventional3d', columns: '2fr 1fr', rows: '1fr 1fr 1fr', areas: [['volume', 'axial'], ['volume', 'coronal'], ['volume', 'sagittal']] },
  { id: 'three-up', label: 'ml.threeUp', columns: '1fr 1fr 1fr', rows: '1fr', areas: [['axial', 'coronal', 'sagittal']] },
  { id: 'three-d', label: 'ml.threeD', columns: '1fr', rows: '1fr', areas: [['volume']] },
  { id: 'axial', label: 'ml.axial', columns: '1fr', rows: '1fr', areas: [['axial']] },
  { id: 'coronal', label: 'ml.coronal', columns: '1fr', rows: '1fr', areas: [['coronal']] },
  { id: 'sagittal', label: 'ml.sagittal', columns: '1fr', rows: '1fr', areas: [['sagittal']] },
];

export function isMprLayout(value: unknown): value is MprLayoutId {
  return typeof value === 'string' && MPR_LAYOUTS.some((l) => l.id === value);
}

/** The layout for a stored or typed id; anything that is not one of ours gives the default. */
export function mprLayout(id: unknown): MprLayoutDef {
  return MPR_LAYOUTS.find((l) => l.id === id) ?? MPR_LAYOUTS[0];
}

/** Value for `grid-template-areas`. */
export function templateAreas(layout: MprLayoutDef): string {
  return layout.areas.map((row) => `"${row.join(' ')}"`).join(' ');
}

/** The panes a layout shows; the others stay alive but out of sight (a viewport must never be given a size of zero). */
export function shownPanes(layout: MprLayoutDef): ReadonlySet<PaneId> {
  return new Set(layout.areas.flat());
}
