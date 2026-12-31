/*
 * The camera move of the opening: it follows the water from the tap down the chute and comes to rest above the basin.
 */

import type { Vec3 } from '../render/camera';
import { smoothstep } from '../core/math';
import { FAUCET_OUTLET } from './tank';

/** Frame the whole tap, then follow the jet down to a close-up of the surface. */
export function tapView(seconds: number): View {
  const t = smoothstep(0.6, 6.5, seconds);
  // Approach from the side so the broad window reflection stays off the impact.
  const yaw = 0.74 + 0.6 * t;
  const pitch = 0.34 + 0.61 * t;
  const c = Math.cos(yaw),
    s = Math.sin(yaw),
    h = Math.cos(pitch),
    v = Math.sin(pitch);
  const forward: Vec3 = [-s * h, c * h, -v];
  const target = [FAUCET_OUTLET[0] - 0.08 + 0.035 * t, 0.23 - 0.13 * t, 0.397 - 0.329 * t];
  const eye = target.map((a, i) => a - forward[i]! * (3.35 - 2.25 * t)) as Vec3;
  return { eye, forward, right: [c, s, 0], up: [-s * v, c * v, h] };
}

/** Seconds between two entries of the path. */
const SPACING = 20 / 24;

/** Position in metres, then rotation about x, y and z in radians. Without rotation the camera looks straight down. */
const PATH = [
  [1.327, -2.8755, 2.0852, 1.261, 0.005, 0.729],
  [1.3805, -2.846, 2.0125, 1.2398, 0.0008, 0.7069],
  [1.4813, -2.7651, 1.8422, 1.1967, -0.007, 0.6651],
  [1.5393, -2.6443, 1.6463, 1.1622, -0.0117, 0.6406],
  [1.5187, -2.4951, 1.4854, 1.1466, -0.0121, 0.6399],
  [1.4613, -2.3312, 1.3677, 1.1354, -0.0123, 0.6394],
  [1.3818, -2.1663, 1.2867, 1.128, -0.0124, 0.639],
  [1.295, -2.0145, 1.2355, 1.1235, -0.0125, 0.6388],
  [1.2155, -1.8898, 1.2074, 1.1212, -0.0126, 0.6387],
  [1.1581, -1.8061, 1.1955, 1.1204, -0.0126, 0.6387],
  [1.1373, -1.7773, 1.1931, 1.1203, -0.0126, 0.6387],
] as const;

/** Where the camera stands and which way it faces. */
export interface View {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

/** The view at a time of the film. */
export function filmView(seconds: number): View {
  const place = Math.min(Math.max(seconds / SPACING, 0), PATH.length - 1);
  const index = Math.min(Math.floor(place), PATH.length - 2);
  const t = place - index;
  const at = (i: number) => PATH[Math.min(Math.max(i, 0), PATH.length - 1)]!;

  // A Catmull-Rom spline: it passes through all entries without a kink.
  const [x, y, z, a, b, c] = at(index).map((p1, n) => {
    const [p0, p2, p3] = [at(index - 1)[n]!, at(index + 1)[n]!, at(index + 2)[n]!];
    return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  }) as [number, number, number, number, number, number];

  // Columns of the rotation matrix Rz(c) * Ry(b) * Rx(a).
  const [sa, ca, sb, cb, sc, cc] = [Math.sin(a), Math.cos(a), Math.sin(b), Math.cos(b), Math.sin(c), Math.cos(c)];
  return {
    eye: [x, y, z],
    right: [cc * cb, sc * cb, -sb],
    up: [cc * sb * sa - sc * ca, sc * sb * sa + cc * ca, cb * sa],
    forward: [-(cc * sb * ca + sc * sa), -(sc * sb * ca - cc * sa), -cb * ca],
  };
}
