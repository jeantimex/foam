/*
 * Which triangles, edges and vertices of a film are neighbours.
 */

/** How many films meet at an edge */
export const BOUNDARY = 1; // on the waterline
export const INTERIOR = 2;
export const JUNCTION = 3; // three films, 120 degrees apart at rest

/**
 * Connectivity of a triangle mesh in which up to three sheets may share an edge.
 *
 * Every vertex has a rank: 0 inside a film, 1 on a single curve (the waterline
 * or a junction), 2 where curves meet.
 */
export class Topology {
  /** Triangles around vertex i are around[start[i] .. start[i + 1]] */
  readonly start: Uint32Array;
  readonly around: Uint32Array;
  /** Vertex pairs */
  readonly edges: Uint32Array;
  /** Triangles sharing each edge */
  readonly kind: Uint8Array;
  /** Edge leaving each corner of each triangle */
  readonly triangleEdges: Uint32Array;
  readonly rank: Uint8Array;
  /** 1 for vertices on the waterline */
  readonly rim: Uint8Array;
  /** Both neighbours along the curve, for rank 1 vertices */
  readonly along: Int32Array;

  constructor(
    readonly count: number,
    readonly triangles: Uint32Array,
  ) {
    const n = triangles.length;
    const start = new Uint32Array(count + 1);
    for (let i = 0; i < n; i++) {
      start[triangles[i] + 1]++;
    }
    for (let i = 0; i < count; i++) {
      start[i + 1] += start[i];
    }
    const fill = start.slice();
    const around = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      around[fill[triangles[i]]++] = (i / 3) | 0;
    }
    this.start = start;
    this.around = around;

    const edges = new Uint32Array(n * 2);
    const kind = new Uint8Array(n);
    this.rank = new Uint8Array(count);
    this.rim = new Uint8Array(count);
    this.along = new Int32Array(count * 2).fill(-1);
    const curves = new Uint8Array(count);
    this.triangleEdges = new Uint32Array(n);
    let e = 0;
    for (let t = 0; t * 3 < n; t++) {
      for (let k = 0; k < 3; k++) {
        const a = triangles[t * 3 + k];
        const b = triangles[t * 3 + ((k + 1) % 3)];
        let sharing = 0;
        let first = true;
        for (let i = start[a]; i < start[a + 1]; i++) {
          const o = around[i];
          if (triangles[o * 3] !== b && triangles[o * 3 + 1] !== b && triangles[o * 3 + 2] !== b) {
            continue;
          }
          if (o < t) {
            first = false;
            break;
          }
          sharing++;
          for (let c = o * 3; c < o * 3 + 3; c++) {
            const from = triangles[c];
            const to = triangles[c % 3 === 2 ? c - 2 : c + 1];
            if ((from === a && to === b) || (from === b && to === a)) {
              this.triangleEdges[c] = e;
            }
          }
        }
        if (!first) {
          continue;
        }
        edges[e * 2] = a;
        edges[e * 2 + 1] = b;
        kind[e++] = sharing;
        if (sharing === INTERIOR) {
          continue;
        }
        if (curves[a] < 2) {
          this.along[a * 2 + curves[a]] = b;
        }
        if (curves[b] < 2) {
          this.along[b * 2 + curves[b]] = a;
        }
        curves[a]++;
        curves[b]++;
        if (sharing === BOUNDARY) {
          this.rim[a] = this.rim[b] = 1;
        }
      }
    }
    this.edges = edges.slice(0, e * 2);
    this.kind = kind.slice(0, e);
    for (let i = 0; i < count; i++) {
      this.rank[i] = curves[i] === 0 ? 0 : curves[i] === 2 ? 1 : 2;
    }
  }

  /** Triangles containing both a and b */
  sharing(a: number, b: number): number[] {
    const found: number[] = [];
    const { start, around, triangles } = this;
    for (let i = start[a]; i < start[a + 1]; i++) {
      const t = around[i] * 3;
      if (triangles[t] === b || triangles[t + 1] === b || triangles[t + 2] === b) {
        found.push(around[i]);
      }
    }
    return found;
  }

  neighbours(a: number): Set<number> {
    const set = new Set<number>();
    const { start, around, triangles } = this;
    for (let i = start[a]; i < start[a + 1]; i++) {
      for (let k = 0; k < 3; k++) {
        set.add(triangles[around[i] * 3 + k]);
      }
    }
    set.delete(a);
    return set;
  }
}
