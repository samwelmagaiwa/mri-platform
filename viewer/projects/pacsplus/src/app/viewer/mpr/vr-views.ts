import type { TranslationKey } from '../../core/i18n/en';

/** Standard views of the 3D model, named by where the viewer stands relative to the patient. */
export type VrViewId = 'anterior' | 'posterior' | 'left' | 'right' | 'superior' | 'inferior';

export interface VrView {
  id: VrViewId;
  /** One letter shown on the button (A, P, L, R, S, I). */
  letter: string;
  titleKey: TranslationKey;
  /** Direction from the patient towards the camera, in DICOM patient coordinates (x to the left, y to the back, z up). */
  normal: [number, number, number];
  /** Which way is up on the screen. */
  up: [number, number, number];
}

export const VR_VIEWS: readonly VrView[] = [
  { id: 'anterior', letter: 'A', titleKey: 'mpr.viewAnterior', normal: [0, -1, 0], up: [0, 0, 1] },
  { id: 'posterior', letter: 'P', titleKey: 'mpr.viewPosterior', normal: [0, 1, 0], up: [0, 0, 1] },
  { id: 'left', letter: 'L', titleKey: 'mpr.viewLeft', normal: [1, 0, 0], up: [0, 0, 1] },
  { id: 'right', letter: 'R', titleKey: 'mpr.viewRight', normal: [-1, 0, 0], up: [0, 0, 1] },
  { id: 'superior', letter: 'S', titleKey: 'mpr.viewSuperior', normal: [0, 0, 1], up: [0, -1, 0] },
  { id: 'inferior', letter: 'I', titleKey: 'mpr.viewInferior', normal: [0, 0, -1], up: [0, -1, 0] },
];

export const isVrViewId = (value: unknown): value is VrViewId => typeof value === 'string' && VR_VIEWS.some((v) => v.id === value);

export const vrView = (id: string): VrView | undefined => VR_VIEWS.find((v) => v.id === id);
