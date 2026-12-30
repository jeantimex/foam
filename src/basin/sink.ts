/*
 * The basin and its chute as a list of flat faces, for the renderer. Rays are tested against them directly, which gives
 * edges and shadows that are perfectly sharp at any zoom. The solver has the same shape as a distance (sink.wgsl).
 *
 * Every face also owns a tile in two maps: the light that reaches it from all around, and the sunlight that comes
 * through the water.
 */

import type { Vec3 } from '../render/camera';

/** Middle of the basin along x, and half its outer and inner width. */
const MIDDLE = -0.0237;
const OUTER = 0.6;
const INNER = 0.5307;
/** Heights of the basin's underside, floor and rim. */
const UNDERSIDE = -0.18;
const FLOOR = -0.0957;
const RIM = 0.18;

/** The chute: its upper lower corner, the directions along it and away from its floor, and its size. */
const START: Vec3 = [-2.5785, 0, 0.7483];
const ALONG: Vec3 = [0.9658, 0, -0.2592];
const AWAY: Vec3 = [0.2592, 0, 0.9658];
const LENGTH = 2.185;
const HALF_WIDTH = 0.2508;
const HALF_CHANNEL = 0.1953;
const THICKNESS = 0.0615;
const HEIGHT = 0.1551;

/** A corner and the two edges that start there. */
type Face = [corner: Vec3, u: Vec3, v: Vec3];

/** A level or upright face of the basin, by opposite corners relative to its middle. */
const basinFace = (from: Vec3, to: Vec3): Face => {
  const edge = from.map((low, i) => to[i]! - low);
  const axes = [0, 1, 2].filter((i) => edge[i] !== 0);
  const [u, v] = axes.map((axis) => edge.map((length, i) => (i === axis ? length : 0)) as Vec3);
  return [[from[0] + MIDDLE, from[1], from[2]], u!, v!];
};

/** A point or direction in the chute: along it, across it, away from its floor. */
const inChute = (along: number, across: number, away: number, origin: Vec3 = START): Vec3 => [
  origin[0] + ALONG[0] * along + AWAY[0] * away,
  across,
  origin[2] + ALONG[2] * along + AWAY[2] * away,
];
const NOWHERE: Vec3 = [0, 0, 0];
const lengthwise = inChute(LENGTH, 0, 0, NOWHERE);
const across = (width: number): Vec3 => [0, width, 0];
const upwards = (height: number) => inChute(0, 0, height, NOWHERE);

const WALL = OUTER - INNER;
const CHUTE_WALL = HALF_WIDTH - HALF_CHANNEL;

const BASIN_FACES: Face[] = [
  basinFace([-INNER, -INNER, FLOOR], [INNER, INNER, FLOOR]),
  // The walls, inside and outside
  ...[INNER, OUTER].flatMap((half) => {
    const low = half === INNER ? FLOOR : UNDERSIDE;
    return [-half, half].flatMap((side) => [
      basinFace([side, -half, low], [side, half, RIM]),
      basinFace([-half, side, low], [half, side, RIM]),
    ]);
  }),
  // The rim
  basinFace([-OUTER, -OUTER, RIM], [OUTER, -INNER, RIM]),
  basinFace([-OUTER, INNER, RIM], [OUTER, OUTER, RIM]),
  basinFace([-OUTER, -INNER, RIM], [WALL - OUTER, INNER, RIM]),
  basinFace([INNER, -INNER, RIM], [OUTER, INNER, RIM]),
];

const CHUTE_FACES: Face[] = [
  [inChute(0, -HALF_CHANNEL, THICKNESS), lengthwise, across(2 * HALF_CHANNEL)],
  [inChute(0, -HALF_WIDTH, 0), lengthwise, across(2 * HALF_WIDTH)],
  ...[-1, 1].flatMap((side): Face[] => [
    [inChute(0, side * HALF_WIDTH, 0), lengthwise, upwards(HEIGHT)],
    [inChute(0, side * HALF_CHANNEL, THICKNESS), lengthwise, upwards(HEIGHT - THICKNESS)],
    [inChute(0, side < 0 ? -HALF_WIDTH : HALF_CHANNEL, HEIGHT), lengthwise, across(CHUTE_WALL)],
  ]),
  // Both ends come last. The renderer knows that they have the shape of a U.
  ...[0, LENGTH].map((along): Face => [inChute(along, -HALF_WIDTH, 0), across(2 * HALF_WIDTH), upwards(HEIGHT)]),
];

export const FACE_COUNT = BASIN_FACES.length + CHUTE_FACES.length;

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** The faces as the shaders read them: `Face` in faces.wgsl. */
export function faceData(): Float32Array<ArrayBuffer> {
  const data = [...BASIN_FACES, ...CHUTE_FACES].flatMap(([corner, u, v]) => {
    const normal = cross(u, v);
    const area = Math.hypot(...normal);
    return [...corner, area, ...normal.map((n) => n / area), 0, ...u, 0, ...v, 0];
  });
  return new Float32Array(data);
}

/** Faces that belong to the basin. The rest is the chute. */
export const BASIN_FACE_COUNT = BASIN_FACES.length;
