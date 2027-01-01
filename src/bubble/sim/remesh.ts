/*
 * Keeps the triangles of a film even while it moves.
 */

import { INTERIOR, Topology } from './topology';

/** A mesh under edit. Labels hold, per triangle, the air region behind and in front of it (0 = open air). */
export interface EditMesh {
  x: number[];
  v: number[];
  /** Thickness, vorticity and stream function per vertex */
  liquid: number[];
  triangles: number[];
  labels: number[];
}

const SPLIT = 1.6;
const COLLAPSE = 0.5;
const MAX_TRIANGLES = 40000;
const DEAD = 255;

const length = (x: ArrayLike<number>, a: number, b: number) =>
  Math.hypot(x[a * 3] - x[b * 3], x[a * 3 + 1] - x[b * 3 + 1], x[a * 3 + 2] - x[b * 3 + 2]);

/** True if any edge is outside the allowed length range or badly connected */
export function needsRemesh(x: Float64Array, topo: Topology, target: number, checkFlips: boolean): boolean {
  const { edges } = topo;
  const long = (SPLIT * target) ** 2;
  const short = (COLLAPSE * target) ** 2;
  for (let e = 0; e < edges.length; e += 2) {
    const a = edges[e] * 3;
    const b = edges[e + 1] * 3;
    const d = (x[a] - x[b]) ** 2 + (x[a + 1] - x[b + 1]) ** 2 + (x[a + 2] - x[b + 2]) ** 2;
    if (d > long || d < short) {
      return true;
    }
  }
  if (checkFlips) {
    for (let e = 0; e < edges.length / 2; e++) {
      if (topo.kind[e] === INTERIOR && flipCandidate(x, topo, e)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Split long edges, collapse short ones and flip bad diagonals.
 * Takes the mesh's current connectivity and returns the new one.
 */
export function remesh(mesh: EditMesh, target: number, topo: Topology): Topology {
  const passes = [
    (t: Topology) => splitLong(mesh, t, target * SPLIT),
    (t: Topology) => collapseShort(mesh, t, target * COLLAPSE, target * SPLIT),
    (t: Topology) => flipEdges(mesh, t),
  ];
  for (const pass of passes) {
    for (let i = 0; i < 2 && pass(topo); i++) {
      topo = new Topology(mesh.x.length / 3, Uint32Array.from(mesh.triangles));
    }
  }
  return topo;
}

function edgesByLength(mesh: EditMesh, topo: Topology, keep: (length: number) => boolean, sign: number): number[] {
  const list: [number, number][] = [];
  for (let e = 0; e < topo.kind.length; e++) {
    const l = length(mesh.x, topo.edges[e * 2], topo.edges[e * 2 + 1]);
    if (keep(l)) {
      list.push([l * sign, e]);
    }
  }
  return list.sort((p, q) => p[0] - q[0]).map((p) => p[1]);
}

function splitLong(mesh: EditMesh, topo: Topology, max: number): boolean {
  const { x, v, liquid, triangles, labels } = mesh;
  if (labels.length / 2 > MAX_TRIANGLES) {
    return false;
  }
  const touched = new Uint8Array(labels.length / 2);
  let changed = false;
  for (const e of edgesByLength(mesh, topo, (l) => l > max, -1)) {
    const a = topo.edges[e * 2];
    const b = topo.edges[e * 2 + 1];
    const faces = topo.sharing(a, b);
    if (faces.some((t) => touched[t])) {
      continue;
    }
    const mid = x.length / 3;
    for (let c = 0; c < 3; c++) {
      x.push((x[a * 3 + c] + x[b * 3 + c]) / 2);
      v.push((v[a * 3 + c] + v[b * 3 + c]) / 2);
      liquid.push((liquid[a * 3 + c] + liquid[b * 3 + c]) / 2);
    }
    for (const t of faces) {
      touched[t] = 1;
      for (let k = 0; k < 3; k++) {
        const i = triangles[t * 3 + k];
        triangles.push(i === a ? mid : i);
        if (i === b) {
          triangles[t * 3 + k] = mid;
        }
      }
      labels.push(labels[t * 2], labels[t * 2 + 1]);
    }
    changed = true;
  }
  return changed;
}

function collapseShort(mesh: EditMesh, topo: Topology, min: number, max: number): boolean {
  const { x, v, liquid, triangles, labels } = mesh;
  const locked = new Uint8Array(x.length / 3);
  let changed = false;
  for (const e of edgesByLength(mesh, topo, (l) => l < min, 1)) {
    let keep = topo.edges[e * 2];
    let drop = topo.edges[e * 2 + 1];
    if (topo.rank[drop] > topo.rank[keep]) {
      [keep, drop] = [drop, keep];
    }
    const low = topo.rank[drop];
    if (low === 2) {
      continue;
    }
    // A curve vertex may only slide along its own curve.
    if (low === 1 && topo.kind[e] === INTERIOR) {
      continue;
    }

    const ringKeep = topo.neighbours(keep);
    const ringDrop = topo.neighbours(drop);
    let blocked = false;
    let common = 0;
    for (const i of ringKeep) {
      if (locked[i]) {
        blocked = true;
      }
      if (ringDrop.has(i)) {
        common++;
      }
    }
    for (const i of ringDrop) {
      if (locked[i]) {
        blocked = true;
      }
    }
    // Otherwise the collapse would pinch the film
    if (blocked || common !== topo.kind[e]) {
      continue;
    }

    const mix = topo.rank[keep] === low ? 0.5 : 0;
    const p = [0, 1, 2].map((c) => x[keep * 3 + c] + (x[drop * 3 + c] - x[keep * 3 + c]) * mix);
    const fits = (moving: number, other: number) => {
      for (let i = topo.start[moving]; i < topo.start[moving + 1]; i++) {
        const t = topo.around[i] * 3;
        const tri = [triangles[t], triangles[t + 1], triangles[t + 2]];
        if (tri.includes(other)) {
          continue;
        }
        const before = tri.map((j) => [x[j * 3], x[j * 3 + 1], x[j * 3 + 2]]);
        const after = tri.map((j, k) => (j === moving ? p : before[k]));
        if (!sameSide(normal(before), normal(after), 0.3)) {
          return false;
        }
        for (const q of after) {
          if (q !== p && Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]) > max) {
            return false;
          }
        }
      }
      return true;
    };
    if (!fits(keep, drop) || !fits(drop, keep)) {
      continue;
    }

    for (let c = 0; c < 3; c++) {
      x[keep * 3 + c] = p[c];
      v[keep * 3 + c] += (v[drop * 3 + c] - v[keep * 3 + c]) * mix;
      liquid[keep * 3 + c] += (liquid[drop * 3 + c] - liquid[keep * 3 + c]) * mix;
    }
    for (let i = topo.start[drop]; i < topo.start[drop + 1]; i++) {
      const t = topo.around[i];
      const k = [0, 1, 2].find((c) => triangles[t * 3 + c] === drop)!;
      const removed = [0, 1, 2].some((c) => triangles[t * 3 + c] === keep);
      triangles[t * 3 + k] = keep;
      if (removed) {
        labels[t * 2] = DEAD;
      }
    }
    for (const i of ringKeep) {
      locked[i] = 1;
    }
    for (const i of ringDrop) {
      locked[i] = 1;
    }
    locked[keep] = locked[drop] = 1;
    changed = true;
  }
  if (changed) {
    compact(mesh);
  }
  return changed;
}

/** If the edge fails the Delaunay test, the two triangles and the corners opposite it */
function flipCandidate(x: ArrayLike<number>, topo: Topology, e: number): [number, number, number, number] | null {
  const a = topo.edges[e * 2];
  const b = topo.edges[e * 2 + 1];
  const { start, around, triangles } = topo;
  let s = -1;
  let t = -1;
  for (let i = start[a]; i < start[a + 1]; i++) {
    const o = around[i] * 3;
    if (triangles[o] !== b && triangles[o + 1] !== b && triangles[o + 2] !== b) {
      continue;
    }
    if (s < 0) {
      s = around[i];
    } else {
      t = around[i];
    }
  }
  const c = triangles[s * 3] + triangles[s * 3 + 1] + triangles[s * 3 + 2] - a - b;
  const d = triangles[t * 3] + triangles[t * 3 + 1] + triangles[t * 3 + 2] - a - b;
  return cotangent(x, c, a, b) + cotangent(x, d, a, b) < -0.1 ? [s, t, c, d] : null;
}

function flipEdges(mesh: EditMesh, topo: Topology): boolean {
  const { x, triangles } = mesh;
  const touched = new Uint8Array(triangles.length / 3);
  const made = new Set<string>();
  let changed = false;
  for (let e = 0; e < topo.kind.length; e++) {
    if (topo.kind[e] !== INTERIOR) {
      continue;
    }
    const found = flipCandidate(x, topo, e);
    if (!found) {
      continue;
    }
    const [s, t, c, d] = found;
    const key = c < d ? `${c},${d}` : `${d},${c}`;
    if (c === d || touched[s] || touched[t] || made.has(key) || topo.sharing(c, d).length) {
      continue;
    }
    const a = topo.edges[e * 2];
    const b = topo.edges[e * 2 + 1];
    // Orient so that triangle s runs p -> q -> c
    const i = [0, 1, 2].find((k) => triangles[s * 3 + k] === c)!;
    const p = triangles[s * 3 + ((i + 1) % 3)];
    const q = p === a ? b : a;
    const at = (...ids: number[]) => normal(ids.map((j) => [x[j * 3], x[j * 3 + 1], x[j * 3 + 2]]));
    const n1 = at(p, q, c);
    const n2 = at(q, p, d);
    const sum = [n1[0] + n2[0], n1[1] + n2[1], n1[2] + n2[2]];
    if (!sameSide(sum, at(p, d, c), 0.5) || !sameSide(sum, at(d, q, c), 0.5)) {
      continue;
    }
    triangles.splice(s * 3, 3, p, d, c);
    triangles.splice(t * 3, 3, d, q, c);
    touched[s] = touched[t] = 1;
    made.add(key);
    changed = true;
  }
  return changed;
}

/** Drop dead triangles and unused vertices */
export function compact(mesh: EditMesh): void {
  const map = new Int32Array(mesh.x.length / 3).fill(-1);
  let count = 0;
  const out: EditMesh = { x: [], v: [], liquid: [], triangles: [], labels: [] };
  for (let t = 0; t < mesh.labels.length / 2; t++) {
    if (mesh.labels[t * 2] === DEAD) {
      continue;
    }
    for (let k = 0; k < 3; k++) {
      const i = mesh.triangles[t * 3 + k];
      let j = map[i];
      if (j < 0) {
        j = map[i] = count++;
        for (let c = 0; c < 3; c++) {
          out.x.push(mesh.x[i * 3 + c]);
          out.v.push(mesh.v[i * 3 + c]);
          out.liquid.push(mesh.liquid[i * 3 + c]);
        }
      }
      out.triangles.push(j);
    }
    out.labels.push(mesh.labels[t * 2], mesh.labels[t * 2 + 1]);
  }
  Object.assign(mesh, out);
}

function cotangent(x: ArrayLike<number>, apex: number, a: number, b: number): number {
  const ux = x[a * 3] - x[apex * 3],
    uy = x[a * 3 + 1] - x[apex * 3 + 1],
    uz = x[a * 3 + 2] - x[apex * 3 + 2];
  const wx = x[b * 3] - x[apex * 3],
    wy = x[b * 3 + 1] - x[apex * 3 + 1],
    wz = x[b * 3 + 2] - x[apex * 3 + 2];
  const cx = uy * wz - uz * wy,
    cy = uz * wx - ux * wz,
    cz = ux * wy - uy * wx;
  return (ux * wx + uy * wy + uz * wz) / (Math.sqrt(cx * cx + cy * cy + cz * cz) + 1e-12);
}

function normal(p: number[][]): number[] {
  const u = [0, 1, 2].map((c) => p[1][c] - p[0][c]);
  const w = [0, 1, 2].map((c) => p[2][c] - p[0][c]);
  return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
}

function sameSide(a: number[], b: number[], cosine: number): boolean {
  const la = Math.hypot(a[0], a[1], a[2]);
  const lb = Math.hypot(b[0], b[1], b[2]);
  if (lb < 1e-10) {
    return false;
  }
  if (la < 1e-10) {
    return true;
  }
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] > cosine * la * lb;
}
