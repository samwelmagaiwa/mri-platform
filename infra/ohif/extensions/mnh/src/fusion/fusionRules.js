/**
 * Fusion (PET on CT) controls: which layer of a viewport they act on, the colormaps offered, and
 * the opacity arithmetic. Pure, so it is testable without the viewer.
 */

/** Colormaps offered for the fused layer, in menu order: [cornerstone name, label]. */
export const FUSION_COLORMAPS = [
  ['hot_iron', 'Hot Iron'],
  ['red_hot', 'Red Hot'],
  ['hsv', 'HSV'],
  ['rainbow_2', 'Rainbow'],
  ['s_pet', 'S PET'],
  ['suv', 'SUV'],
  ['perfusion', 'Perfusion'],
  ['ge', 'GE'],
  ['ge_256', 'GE 256'],
  ['siemens', 'Siemens'],
  ['Grayscale', 'Grayscale'],
];

const NOT_IMAGE_LAYERS = new Set(['SEG', 'RTSTRUCT', 'SR']);

/**
 * The display set fused on top in a viewport, or null when the viewport shows a single image layer.
 * Segmentations and other overlays are not fusion layers. With PET present, PET is the fused layer
 * (CT is the anatomy underneath); otherwise the last layer added.
 */
export function fusionLayer(displaySets) {
  const layers = (displaySets || []).filter(
    ds => ds && !ds.isOverlayDisplaySet && !NOT_IMAGE_LAYERS.has(String(ds.Modality).toUpperCase())
  );
  if (layers.length < 2) {
    return null;
  }
  return layers.find(ds => String(ds.Modality).toUpperCase() === 'PT') ?? layers[layers.length - 1];
}

/** A colormap opacity (a number, or a ramp of {value, opacity} points) as one 0–1 level: its highest point. */
export function opacityLevel(opacity) {
  if (Array.isArray(opacity)) {
    return opacity.reduce((max, point) => Math.max(max, Number(point?.opacity) || 0), 0);
  }
  const value = Number(opacity);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1;
}

/**
 * The shape of an opacity ramp with its highest point at 1, or null for a plain number. Kept so the
 * slider can scale the ramp up and down without losing its shape (PET fusion ramps keep the lowest
 * values see-through, so the CT stays visible where there is no uptake).
 */
export function opacityShape(opacity) {
  if (!Array.isArray(opacity)) {
    return null;
  }
  const max = opacityLevel(opacity);
  return max > 0 ? opacity.map(point => ({ value: point.value, opacity: point.opacity / max })) : null;
}

/** The opacity for a slider level (0–1): the ramp scaled to that level, or the level itself. */
export function applyOpacityLevel(shape, level) {
  const clamped = Math.min(1, Math.max(0, Number(level) || 0));
  return shape ? shape.map(point => ({ value: point.value, opacity: point.opacity * clamped })) : clamped;
}

/**
 * Slider position (0–1) to layer opacity, and back. Cornerstone's legacy volume rendering shows
 * low opacities as nearly invisible, so OHIF maps its own opacity slider through a gamma curve
 * (1/5 there, 1 on the newer rendering path); using the same curve makes each step of the slider a
 * similar visible change.
 */
export const sliderToOpacity = (position, gamma = 1) => Math.pow(Math.min(1, Math.max(0, position)), gamma);
export const opacityToSlider = (opacity, gamma = 1) => Math.pow(Math.min(1, Math.max(0, opacity)), 1 / gamma);
