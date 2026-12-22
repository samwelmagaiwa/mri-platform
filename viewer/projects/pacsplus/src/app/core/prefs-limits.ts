/**
 * Bounds for the preferences that guard something. Preferences live in localStorage, which anyone with access to the
 * computer can edit, so every stored value is checked against these before it is used.
 */

/** Idle sign-out, in whole minutes. The upper bound keeps an unattended workstation from staying signed in for hours. */
export const IDLE_MINUTES = { min: 1, max: 120, fallback: 15 } as const;

/** Size of one screen pixel in mm. A real monitor is about 0.1-0.5 mm; the Real Size dialog allows 20-1000 mm over 500 px. */
export const PIXEL_PITCH_MM = { min: 20 / 500, max: 1000 / 500 } as const;

/** A whole number of minutes within bounds. Anything that is not a number (NaN, text, null) gets the default, never "no limit". */
export function sanitizeIdleMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return IDLE_MINUTES.fallback;
  return Math.min(IDLE_MINUTES.max, Math.max(IDLE_MINUTES.min, Math.round(value)));
}

/** A usable pixel size, or null (= "not set up") for anything else, so Real Size can never divide by zero or go negative. */
export function sanitizePixelPitch(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= PIXEL_PITCH_MM.min && value <= PIXEL_PITCH_MM.max
    ? value
    : null;
}

/** Background loading of the whole series on screen: on unless the user switched it off (only a real boolean counts). */
export function sanitizePrefetch(value: unknown): boolean {
  return typeof value === 'boolean' ? value : true;
}

/** Wheel direction: only a real boolean counts; the default is "wheel down = next image". */
export function sanitizeWheelForward(value: unknown): boolean {
  return typeof value === 'boolean' ? value : true;
}
