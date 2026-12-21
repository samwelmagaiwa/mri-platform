import { IDLE_MINUTES, PIXEL_PITCH_MM, sanitizeIdleMinutes, sanitizePixelPitch, sanitizeWheelForward } from './prefs-limits';

describe('prefs limits', () => {
  it('keeps a sane idle time and rounds it to whole minutes', () => {
    expect(sanitizeIdleMinutes(30)).toBe(30);
    expect(sanitizeIdleMinutes(7.6)).toBe(8);
  });

  it('clamps an idle time that is out of bounds instead of dropping it', () => {
    expect(sanitizeIdleMinutes(0)).toBe(IDLE_MINUTES.min);
    expect(sanitizeIdleMinutes(-5)).toBe(IDLE_MINUTES.min);
    expect(sanitizeIdleMinutes(240)).toBe(IDLE_MINUTES.max);
    expect(sanitizeIdleMinutes(1e12)).toBe(IDLE_MINUTES.max);
  });

  it('never turns a bad idle value into "no limit"', () => {
    for (const bad of [NaN, Infinity, -Infinity, '30', null, undefined, {}, [], true]) {
      expect(sanitizeIdleMinutes(bad)).withContext(String(bad)).toBe(IDLE_MINUTES.fallback);
    }
  });

  it('accepts only a plausible pixel size', () => {
    expect(sanitizePixelPitch(0.27)).toBe(0.27);
    expect(sanitizePixelPitch(1.11)).toBe(1.11);
    for (const bad of [0, -0.3, NaN, Infinity, 0.001, PIXEL_PITCH_MM.max + 1, '0.27', null, undefined]) {
      expect(sanitizePixelPitch(bad)).withContext(String(bad)).toBeNull();
    }
  });

  it('takes the wheel direction only from a real boolean', () => {
    expect(sanitizeWheelForward(false)).toBeFalse();
    expect(sanitizeWheelForward(true)).toBeTrue();
    for (const bad of ['false', 0, 1, null, undefined, {}]) expect(sanitizeWheelForward(bad)).toBeTrue();
  });
});
