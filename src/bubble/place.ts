/*
 * Where the simulation lies in the scene. It measures in units of about 13 cm, with y up and the water at y = 0. The
 * scene is in metres with z up (sink.ts). `to_scene` in bubbleplace.wgsl does the same as `toScene`.
 */

import { FLOOR, INNER as INNER_METRES, MIDDLE, RIM as RIM_HEIGHT } from '../basin/sink';
import type { Vec3 } from '../render/camera';

/** Half the inner width of the basin, in units of the simulation. */
export const INNER = 4;
/** Metres per unit. */
export const SCALE = INNER_METRES / INNER;
/** Height of the still water in the scene. */
export const WATER = FLOOR + 1.05 * SCALE;
/** Top of the basin above the water, in units. */
export const RIM = (RIM_HEIGHT - WATER) / SCALE;

export const toScene = ([x, y, z]: Vec3): Vec3 => [x * SCALE + MIDDLE, -z * SCALE, y * SCALE + WATER];
export const fromScene = ([x, y, z]: Vec3): Vec3 => [(x - MIDDLE) / SCALE, (z - WATER) / SCALE, -y / SCALE];
export const directionFromScene = ([x, y, z]: Vec3): Vec3 => [x, z, -y];
