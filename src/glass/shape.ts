/*
 * The tumbler: a curve turned around the vertical axis. The solver and the renderer read the same table of distances,
 * so water meets the glass exactly where it is drawn.
 *
 * Everything in this scene is ten times as large as in life. A glass of 11.5 cm is 1.15 m high here, and gravity stays as it
 * is. Water in it then moves like water in a real glass in slow motion, √10 times slower (Froude scaling), and the
 * solver works with cells and speeds it is made for.
 */

/** Radius and height in metres. */
type Point = [radius: number, height: number];

/** Outside of the glass, from the middle of its foot up to the rim. */
const OUTSIDE: Point[] = [
  [0, 0],
  [0.1, 0],
  [0.168, 0.004],
  [0.208, 0.022],
  [0.248, 0.06],
  [0.282, 0.11],
  [0.312, 0.175],
  [0.337, 0.255],
  [0.358, 0.35],
  [0.374, 0.47],
  [0.38, 0.6],
  [0.374, 0.75],
  [0.357, 0.9],
  [0.331, 1.03],
  [0.303, 1.143],
];
/** The rim is melted round. */
const RIM: Point[] = [
  [0.2985, 1.149],
  [0.294, 1.143],
];
/** The inside, from the rim down to the middle of the floor. The foot is thick, and the corner is wide. */
const INSIDE: Point[] = [
  [0.3195, 1.03],
  [0.344, 0.9],
  [0.3635, 0.75],
  [0.3685, 0.6],
  [0.3615, 0.47],
  [0.342, 0.37],
  [0.32, 0.305],
  [0.292, 0.258],
  [0.255, 0.226],
  [0.205, 0.207],
  [0.13, 0.199],
  [0, 0.196],
];

/** Pieces between two entries. */
const STEPS = 24;

/** Points on a Catmull-Rom spline through all entries. */
function spline(points: Point[]): Point[] {
  const at = (i: number) => points[Math.min(Math.max(i, 0), points.length - 1)]!;
  const curve: Point[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    for (let n = 0; n < STEPS; n++) {
      const t = n / STEPS;
      curve.push(
        [0, 1].map((axis) => {
          const [a, b, c, d] = [at(i - 1)[axis]!, at(i)[axis]!, at(i + 1)[axis]!, at(i + 2)[axis]!];
          return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        }) as Point,
      );
    }
  }
  curve.push(points.at(-1)!);
  return curve;
}

/** The table: distances every 2 mm, from the axis outwards and from below the foot to above the rim. As in glassshape.wgsl. */
const CELL = 0.002;
export const SHAPE_COLUMNS = 256;
export const SHAPE_ROWS = 640;
const SHAPE_BOTTOM = -0.05;
/**
 * Per entry: signed distance (negative inside the glass), the direction away from the glass along radius and height,
 * and distance to the inner side, positive in the room for the water.
 */
export function shapeTable(): Float32Array<ArrayBuffer> {
  const outline = spline([...OUTSIDE, ...RIM, ...INSIDE]);
  const count = outline.length;
  // Normals of the corners, the mean of both sides. Between corners they are blended, so reflections show no facets.
  const sides = outline.slice(1).map(([r, z], i) => {
    const [dr, dz] = [r - outline[i]![0], z - outline[i]![1]];
    const length = Math.hypot(dr, dz) || 1;
    return [dz / length, -dr / length] as const;
  });
  const normals = outline.map((_, i) => {
    const [a, b] = [sides[Math.max(i - 1, 0)]!, sides[Math.min(i, sides.length - 1)]!];
    const [r, z] = [a[0] + b[0], a[1] + b[1]];
    const length = Math.hypot(r, z) || 1;
    return i === 0 || i === count - 1 ? ([0, i === 0 ? -1 : 1] as const) : ([r / length, z / length] as const);
  });

  // The inner side begins at the last point of the rim.
  const innerStart = (OUTSIDE.length + RIM.length - 1) * STEPS;
  const table = new Float32Array(SHAPE_COLUMNS * SHAPE_ROWS * 4);
  for (let row = 0; row < SHAPE_ROWS; row++) {
    const z = SHAPE_BOTTOM + row * CELL;
    for (let column = 0; column < SHAPE_COLUMNS; column++) {
      const r = column * CELL;
      let best = Infinity;
      let inner = Infinity;
      let nearest = 0;
      let share = 0;
      for (let i = 0; i < count - 1; i++) {
        const [r0, z0] = outline[i]!;
        const [r1, z1] = outline[i + 1]!;
        const [dr, dz] = [r1 - r0, z1 - z0];
        const t = Math.min(Math.max(((r - r0) * dr + (z - z0) * dz) / (dr * dr + dz * dz || 1), 0), 1);
        const [x, y] = [r - r0 - t * dr, z - z0 - t * dz];
        const square = x * x + y * y;
        if (square < best) {
          [best, nearest, share] = [square, i, t];
        }
        if (i >= innerStart) {
          inner = Math.min(inner, square);
        }
      }
      const [a, b] = [normals[nearest]!, normals[nearest + 1]!];
      const normal = [a[0] + (b[0] - a[0]) * share, a[1] + (b[1] - a[1]) * share] as const;
      const [r0, z0] = outline[nearest]!;
      const [r1, z1] = outline[nearest + 1]!;
      const outwards = (r - r0 - share * (r1 - r0)) * normal[0] + (z - z0 - share * (z1 - z0)) * normal[1];
      const length = Math.hypot(...normal);
      // Below the rim the rim itself can be the nearest point, though the place is in the room.
      const [mouth, brim] = RIM.at(-1)!;
      const inRoom = outwards >= 0 && ((r < mouth && z > brim / 2) || (z <= brim && nearest >= innerStart));
      table.set(
        [
          Math.sqrt(best) * (outwards < 0 ? -1 : 1),
          normal[0] / length,
          normal[1] / length,
          Math.sqrt(inner) * (inRoom ? 1 : -1),
        ],
        (row * SHAPE_COLUMNS + column) * 4,
      );
    }
  }
  return table;
}

/** Litres between the floor of the glass and a height, in the size of the scene. */
export function litresUpTo(height: number): number {
  const wall = spline(INSIDE);
  let litres = 0;
  for (let i = 1; i < wall.length; i++) {
    const [r0, z0] = wall[i - 1]!;
    const [r1, z1] = wall[i]!;
    const [low, high] = [Math.min(z1, height), Math.min(z0, height)];
    litres += Math.PI * ((r0 + r1) / 2) ** 2 * Math.max(high - low, 0) * 1000;
  }
  return litres;
}
