/*
 * Small math helpers.
 */

/** Factor from degrees to radians. */
export const DEGREE = Math.PI / 180;

export const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);

/** Smooth ramp from 0 at `low` to 1 at `high`. */
export const smoothstep = (low: number, high: number, value: number) => {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};

/** From a colour value on the screen to an amount of light, both from 0 to 1. */
export const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
