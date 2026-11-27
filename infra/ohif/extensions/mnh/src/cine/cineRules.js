/**
 * When MNH Reading opens the cine player by itself, and the frame-rate range it offers.
 * Pure, so it is testable without the viewer.
 */

/** Modalities read as moving images: ultrasound, angiography, fluoroscopy, intravascular US. */
export const CINE_MODALITIES = ['US', 'XA', 'XRF', 'IVUS', 'OT'];

export const MIN_FPS = 1;
export const MAX_FPS = 60;

/**
 * Whether a series should open with the cine player: a cine modality, or a multi-frame series that
 * carries a frame time (a recorded clip). Multi-frame series without timing, such as enhanced CT or
 * MR, are stacks of slices, not clips, so they open without it.
 */
export function isCineSeries(displaySet) {
  if (!displaySet) {
    return false;
  }
  if (CINE_MODALITIES.includes(String(displaySet.Modality || '').toUpperCase())) {
    return true;
  }
  const frames = Number(displaySet.numImageFrames ?? displaySet.instance?.NumberOfFrames ?? 0);
  const instance = displaySet.instance || displaySet.instances?.[0] || {};
  const hasTiming = Boolean(displaySet.FrameRate || instance.FrameTime || instance.CineRate || instance.RecommendedDisplayFrameRate);
  return frames > 1 && hasTiming;
}

/** A frame rate within the player's range, as a whole number. */
export function clampFps(fps) {
  const value = Math.round(Number(fps));
  if (!Number.isFinite(value)) {
    return 24;
  }
  return Math.min(MAX_FPS, Math.max(MIN_FPS, value));
}
