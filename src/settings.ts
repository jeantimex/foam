/*
 * Everything the panel can tune, and how it reaches the shaders.
 *
 * `settings` is one plain object that the panel writes and the rest of the app reads. At the default values the picture
 * is the reference one, and most values are plain multipliers with 1 as the default.
 *
 * The `...Block` functions turn settings into lists of numbers, in the order in which the shaders declare them. Work
 * that is the same for every pixel, such as the colour of the sun at a given height, is done here once per frame.
 */

import { clamp, DEGREE, smoothstep } from './core/math';

export const DEFAULTS = {
  water: { color: '#1a8d9a', transparency: 1, ripples: 1, reflections: 1, caustics: 0 },
  light: { direction: -25.8, height: 51.3, sun: 1, sky: 1 },
  motion: { waves: 1, apic: 1, stiffness: 5, viscosity: 3 },
  emission: { amount: 1, openSea: 1, shear: 1, speed: 1 },
  foam: { color: '#e2e9ee', coverage: 1, size: 1, bubbles: 1, cohesion: 1, lifetime: 1, spread: 1 },
  bubbles: { brightness: 1, rise: 1, lifetime: 1 },
  spray: { amount: 1, size: 1, drag: 1 },
};
export type Settings = typeof DEFAULTS;
export const settings: Settings = structuredClone(DEFAULTS);

// ---------------------------------------------------------------------------------------------------------------------
// Colour of water and foam

/** Red, green and blue of a colour such as #1a8d9a, in linear light. Screens store colours with the sRGB curve. */
const toLinear = (hex: string) =>
  [1, 3, 5].map((start) => {
    const value = parseInt(hex.slice(start, start + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });

/** Linear ratio of a picked colour to the default one: exactly 1 for the default. */
const colorRatio = (hex: string, defaultHex: string) => {
  const usual = toLinear(defaultHex);
  return toLinear(hex).map((value, i) => value / usual[i]!);
};

/** A colour without its brightness: the strongest of red, green and blue becomes 1. */
const hue = (hex: string) => {
  const linear = toLinear(hex);
  return linear.map((value) => value / Math.max(...linear, 1e-6));
};

/** Optical properties of the default water, for red, green and blue. Red is absorbed most, so deep water is teal. */
const SCATTER = [0.03, 0.31, 0.335];
/** Per metre. */
const ABSORB = [17.0, 7.0, 6.2];

/** Look of water and foam, laid out like the part of `View` in view.wgsl that starts at `scatter`. */
export function lookBlock({ water, foam, bubbles, motion }: Settings): number[] {
  // Deep water shows scattered light over absorption, so the picked colour scales that quotient. Absorption also shifts
  // a little, away from the picked colour, so rock seen through the water takes on the same tint.
  const picked = colorRatio(water.color, DEFAULTS.water.color);
  // The power is the one that links the default color to its own absorption, so a grey pick absorbs all colors alike.
  const middle = Math.cbrt(picked.reduce((product, ratio) => product * Math.max(ratio, 1e-3), 1));
  // Transparency: 1 is natural. Towards 0 light gets ten times less far, and waves look like solid colour. Towards 2 it
  // gets ten times further, and the colour of the water itself fades as well, or deep water would never turn clear.
  const thinning = 10 ** (1 - water.transparency);
  const colorLeft = 1 - 0.85 * smoothstep(1, 2, water.transparency);
  const absorb = ABSORB.map((usual, i) => {
    const shift = clamp((Math.max(picked[i]!, 1e-3) / middle) ** -0.293, 0.4, 2.5);
    return usual * shift * thinning;
  });
  const scatter = SCATTER.map((usual, i) => usual * picked[i]! * (absorb[i]! / ABSORB[i]!) * colorLeft);

  // What the picked colour adds to pale things such as foam: the difference in hue, not in brightness. A grey pick has
  // hardly any hue of its own, so it adds little, or foam on grey water would turn pink: the default has next to no red.
  // It is added, not multiplied, for the same reason. Zero at the default colour.
  const usualHue = hue(DEFAULTS.water.color);
  const pickedHue = hue(water.color);
  const paleTint = pickedHue.map((value, i, all) => 0.27 * (1 - Math.min(...all)) * (value - usualHue[i]!));
  // Bluer water than the default takes green out of the foam. Red has to go with it, in the proportion in which pale
  // foam holds the two, or what is left is pink. Water that is reddish itself keeps its red.
  const isCool = 1 - smoothstep(0.1, 0.35, pickedHue[0]!);
  paleTint[0]! += 0.62 * Math.min(paleTint[1]!, 0) * isCool;

  return [
    ...scatter,
    // Ripples come from the wind, and so do waves: without waves the water is a mirror.
    water.ripples * Math.min(1, motion.waves / 0.5),
    ...absorb,
    water.reflections,
    ...colorRatio(foam.color, DEFAULTS.foam.color),
    foam.coverage,
    ...paleTint,
    bubbles.brightness,
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Sun and sky

/** Colour and strength of the sun at its default height. */
const SUN_COLOR = [4.95, 4.75, 4.4];
/** How much light one thickness of air takes out of red, green and blue. Blue goes first, which reddens a low sun. */
const AIR_ABSORPTION = [0.045, 0.105, 0.21];
/** Colour of the sky at night, relative to the day. */
const NIGHT_SKY = [0.3, 0.34, 0.46];
/** How a low sun warms the light of the sky. */
const DUSK_SHIFT = [0.1, -0.04, -0.12];
/** The glow around a low sun. */
const DUSK_GLOW = [1.5, 0.62, 0.22];

/** Air the sunlight crosses, relative to the sun overhead (Kasten and Young 1989). `height` in degrees. */
const airMass = (height: number) => 1 / (Math.sin(height * DEGREE) + 0.50572 * (height + 6.07995) ** -1.6364);

/** Rough brightness of the scene for a height of the sun, from the sky and from the sun itself. */
const sceneBrightness = (height: number) =>
  0.45 * smoothstep(-6, 32, height) +
  0.55 * smoothstep(0, 5, height) * Math.exp(-0.105 * airMass(height)) * Math.sin(Math.max(height, 0) * DEGREE);

/**
 * Sun and sky, laid out like the end of `View` in view.wgsl. A low sun shines through more air, which takes out blue
 * first.
 */
export function lightBlock({ light }: Settings, caustics = false): number[] {
  const { height } = light;
  const usualHeight = DEFAULTS.light.height;
  const azimuth = light.direction * DEGREE;
  const level = Math.cos(height * DEGREE); // length of the direction seen from above

  // Direct sun, as a share of the default: how much is left after crossing more or less air, fading out at the horizon.
  const risen = smoothstep(0, 5, height);
  const extraAir = airMass(height) - airMass(usualHeight);
  const sunShare = AIR_ABSORPTION.map((loss) => Math.exp(-loss * extraAir) * risen * light.sun);

  // Light of the sky: between night and day, warmer while the sun is low.
  const day = smoothstep(-6, 32, height) / smoothstep(-6, 32, usualHeight);
  const lowSun = 1 - smoothstep(4, 30, height);
  const skyShare = NIGHT_SKY.map(
    (night, i) => (night + (1 - night) * day) * (1 + lowSun * day * DUSK_SHIFT[i]!) * light.sky,
  );

  // Sun that falls in at a slant spreads over more water, so less of it gets below the surface.
  const slant = 0.35 + (0.65 * Math.sin(height * DEGREE)) / Math.sin(usualHeight * DEGREE);

  // Like a camera or an eye, open up part of the way when the light is weak because of the hour, but not because of the
  // strength sliders.
  const exposure = Math.min((sceneBrightness(usualHeight) / Math.max(sceneBrightness(height), 1e-3)) ** 0.45, 2.2);
  const sun = sunShare.map((value) => value * exposure);
  const sky = skyShare.map((value) => value * exposure);

  // Zeros fill up each vector to four numbers, as WGSL lays them out.
  return [
    Math.sin(azimuth) * level,
    Math.cos(azimuth) * level,
    Math.sin(height * DEGREE),
    0,
    ...sun.map((value, i) => value * SUN_COLOR[i]!),
    0,
    ...sky,
    0,
    ...sun.map((value) => value * slant),
    0,
    ...DUSK_GLOW.map((value) => value * lowSun * smoothstep(-1, 6, height) * light.sun),
    Number(caustics),
  ];
}

// The path of the sun when it moves by itself: from one side to the other, 55 degrees high at noon.
const SUNRISE = -110;
const SUNSET = 110;
const NOON_HEIGHT = 55;

/** Sun through one day; `time` runs from sunrise at 0 to sunset at 1. */
export const sunAt = (time: number) => ({
  direction: SUNRISE + (SUNSET - SUNRISE) * time,
  height: NOON_HEIGHT * Math.sin(Math.PI * time),
});

/** The time of day that fits a direction, so that the cycle starts where the sun stands. Keeps clear of the night. */
export const dayOf = (direction: number) => clamp((direction - SUNRISE) / (SUNSET - SUNRISE), 0.02, 0.98);

// ---------------------------------------------------------------------------------------------------------------------
// Behaviour of whitewater and particles

/** Laid out like the end of `Params` in common.wgsl, which starts at `seaFoam`. */
export function motionBlock({ motion, emission, foam, bubbles, spray }: Settings): number[] {
  const calm = 1 - Math.min(motion.waves, 1); // 0 at normal waves, 1 on a flat sea
  return [
    emission.openSea,
    spray.amount,
    emission.shear,
    emission.speed,
    foam.lifetime,
    foam.spread,
    bubbles.lifetime,
    bubbles.rise,
    spray.drag,
    motion.apic,
    foam.cohesion,
    calm,
    foam.bubbles,
    motion.stiffness,
    motion.viscosity,
    0, // length of a substep, which `Sim` fills in
  ];
}
