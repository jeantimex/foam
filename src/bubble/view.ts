/*
 * The camera as the simulation sees it, in its own units (place.ts).
 */

import { DEGREE } from '../core/math';
import { cross, type Camera, type Vec3 } from '../render/camera';
import { directionFromScene, fromScene } from './place';

/** Vertical field of view of a wide picture. */
const FIELD_OF_VIEW = 32 * DEGREE;
/** Narrower pictures keep this width, so that both bubbles fit. */
const NARROWEST = 1.25;
const NEAR = 0.1;
const FAR = 120;

export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export { cross };

/** Tangent of half the vertical field of view for a shape of picture. */
export const tanHalfHeight = (aspect: number): number => Math.tan(FIELD_OF_VIEW / 2) * Math.max(1, NARROWEST / aspect);

export interface Eye {
  eye: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
}

export const eyeOf = (camera: Camera): Eye => ({
  eye: fromScene(camera.eye),
  forward: directionFromScene(camera.forward),
  right: directionFromScene(camera.right),
  up: directionFromScene(camera.up),
});

/** Direction through a point of the picture. Both coordinates run from -1 to 1, to the right and up. */
export function rayThrough({ forward, right, up }: Eye, x: number, y: number, aspect: number): Vec3 {
  const t = tanHalfHeight(aspect);
  const ray = forward.map((f, i) => f + right[i] * x * t * aspect + up[i] * y * t);
  const length = Math.hypot(...ray);
  return ray.map((c) => c / length) as Vec3;
}

/** From places to the picture, column by column, with depth from 0 to 1. */
export function viewProjection({ eye, forward, right, up }: Eye, aspect: number): Float32Array {
  const sy = 1 / tanHalfHeight(aspect);
  const sx = sy / aspect;
  const a = FAR / (FAR - NEAR);
  const columns = [0, 1, 2].flatMap((i) => [right[i] * sx, up[i] * sy, forward[i] * a, forward[i]]);
  return new Float32Array([
    ...columns,
    -dot(right, eye) * sx,
    -dot(up, eye) * sy,
    -dot(forward, eye) * a - NEAR * a,
    -dot(forward, eye),
  ]);
}
