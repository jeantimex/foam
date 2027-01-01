/*
 * The mesh that draws all small bubbles.
 */

import { createDome } from './sim/dome';
import { MAX_SMALL, type SmallBubble } from './sim/foam';
import { Topology } from './sim/topology';

/** Walls between touching bubbles that can be drawn at once, and the corners of each */
const MAX_WALLS = 128;
const WALL_STEPS = 12;
/** Width of the bead of liquid where films meet, relative to the smaller bubble, and as the shader draws it */
const BORDER = 0.11;
const BEAD = 0.03;
const WHOLE = 1000;

/**
 * All small bubbles in one mesh, laid out like a film's. Each is half a ball, cut off where it meets its
 * neighbours, with a flat wall across every cut.
 */
export class FoamMesh {
  readonly data: Float32Array<ArrayBuffer>;
  readonly triangles: Uint32Array<ArrayBuffer>;
  readonly edges: Uint32Array<ArrayBuffer>;
  private readonly dome;

  constructor(
    private readonly stride: number,
    rings: number,
  ) {
    this.dome = createDome(1, rings);
    const { positions, triangles } = this.dome;
    const count = positions.length / 3;
    const domeEdges = new Topology(count, Uint32Array.from(triangles)).edges;
    const all: number[] = [];
    const edges: number[] = [];
    for (let b = 0; b < MAX_SMALL; b++) {
      for (const i of triangles) {
        all.push(b * count + i);
      }
      for (const i of domeEdges) {
        edges.push(b * count + i);
      }
    }
    const start = MAX_SMALL * count;
    const corners = WALL_STEPS + 2;
    for (let w = 0; w < MAX_WALLS; w++) {
      const middle = start + w * corners;
      for (let k = 1; k <= WALL_STEPS; k++) {
        all.push(middle, middle + k, middle + k + 1);
      }
    }
    this.data = new Float32Array((start + MAX_WALLS * corners) * stride);
    this.triangles = Uint32Array.from(all);
    this.edges = Uint32Array.from(edges);
  }

  /** Return the number of triangles in use, excluding spare dome and wall slots. */
  update(bubbles: SmallBubble[], time: number): number {
    const { data, stride, dome } = this;
    const { positions } = dome;
    const count = positions.length / 3;
    data.fill(0);
    const wallStart = MAX_SMALL * count * stride;
    let wall = wallStart;
    bubbles.forEach((b, index) => {
      // Cuts: direction to the neighbour, distance of the cut from the middle, and scale of the border
      const cuts: [number, number, number, number][] = [];
      bubbles.forEach((other, o) => {
        if (o === index) {
          return;
        }
        const dx = other.x - b.x;
        const dz = other.z - b.z;
        const d = Math.hypot(dx, dz);
        if (d >= b.radius + other.radius || d < 1e-6) {
          return;
        }
        const at = (d * d + b.radius ** 2 - other.radius ** 2) / (2 * d);
        if (Math.abs(at) >= b.radius) {
          return;
        }
        cuts.push([dx / d, dz / d, at, BEAD / (BORDER * Math.min(b.radius, other.radius))]);
        if (o < index || wall + (WALL_STEPS + 2) * stride > data.length) {
          return;
        }
        const half = Math.sqrt(b.radius ** 2 - at * at);
        const [nx, nz] = [dx / d, dz / d];
        const put = (along: number, up: number) => {
          data.set(
            [b.x + nx * at - nz * along, up, b.z + nz * at + nx * along, nx, 0, nz, 0.3 + 0.2 * b.seed, WHOLE, 1],
            wall,
          );
          wall += stride;
        };
        put(0, 0);
        for (let k = 0; k <= WALL_STEPS; k++) {
          const angle = (Math.PI * k) / WALL_STEPS;
          put(half * Math.cos(angle), half * Math.sin(angle));
        }
      });
      const turn = b.seed * 40;
      for (let i = 0; i < count; i++) {
        const [nx, ny, nz] = [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
        let edge = WHOLE;
        for (const [cx, cz, at, scale] of cuts) {
          edge = Math.min(edge, (at - (nx * cx + nz * cz) * b.radius) * scale);
        }
        // Drained thin at the top, with slow swirls
        const swirl =
          Math.sin(3 * nx + turn + 0.35 * time) * Math.cos(2.6 * nz - turn) + 0.5 * Math.sin(5 * (nx - nz) + 2 * turn);
        const thickness = 0.24 + 0.16 * b.seed + 0.3 * (1 - ny) + 0.06 * swirl;
        data.set(
          [b.x + nx * b.radius, ny * b.radius, b.z + nz * b.radius, nx, ny, nz, thickness, edge, 1],
          (index * count + i) * stride,
        );
      }
    });
    const walls = (wall - wallStart) / ((WALL_STEPS + 2) * stride);
    return bubbles.length * (dome.triangles.length / 3) + walls * WALL_STEPS;
  }
}
