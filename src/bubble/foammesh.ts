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
// FoamInput in bubblemesh.wgsl, in 32-bit words. Each dome can meet every other dome.
const DOMES = 4;
const RANGES = DOMES + MAX_SMALL * 4;
const WALLS = RANGES + MAX_SMALL * 2;
const CUTS = WALLS + MAX_WALLS * 2;

/**
 * All small bubbles in one mesh, laid out like a film's. Each is half a ball, cut off where it meets its
 * neighbours, with a flat wall across every cut.
 */
export class FoamMesh {
  readonly input = new Float32Array(CUTS + MAX_SMALL * (MAX_SMALL - 1) * 4);
  private readonly indices = new Uint32Array(this.input.buffer);
  readonly normals: Float32Array<ArrayBuffer>;
  readonly vertexCount: number;
  inputLength = 0;
  readonly triangles: Uint32Array<ArrayBuffer>;
  readonly edges: Uint32Array<ArrayBuffer>;
  private readonly domeTriangles: number;

  constructor(rings: number) {
    const { positions, triangles } = createDome(1, rings);
    const count = positions.length / 3;
    this.domeTriangles = triangles.length / 3;
    this.normals = Float32Array.from(positions);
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
    this.vertexCount = start + MAX_WALLS * corners;
    this.indices[2] = count;
    this.triangles = Uint32Array.from(all);
    this.edges = Uint32Array.from(edges);
  }

  /** Pack the contact planes once per bubble. The GPU expands these into all the vertices. */
  update(bubbles: SmallBubble[], time: number): number {
    const { input, indices } = this;
    input[0] = time;
    indices[1] = bubbles.length;
    let walls = 0;
    let cuts = 0;
    bubbles.forEach((b, index) => {
      input.set([b.x, b.z, b.radius, b.seed], DOMES + 4 * index);
      indices[RANGES + 2 * index] = cuts;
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
        // Both domes need a cut, but only the first draws the wall.
        if (index < o && walls < MAX_WALLS) {
          indices[WALLS + 2 * walls] = index;
          indices[WALLS + 2 * walls + 1] = cuts;
          walls++;
        }
        input.set([dx / d, dz / d, at, BEAD / (BORDER * Math.min(b.radius, other.radius))], CUTS + 4 * cuts);
        cuts++;
      });
      indices[RANGES + 2 * index + 1] = cuts;
    });
    indices[3] = walls;
    this.inputLength = CUTS + 4 * cuts;
    return bubbles.length * this.domeTriangles + walls * WALL_STEPS;
  }
}
