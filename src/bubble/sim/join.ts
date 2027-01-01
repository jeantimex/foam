/*
 * Joins two bubbles that touch, so that they share a wall.
 */

import type { Film } from './film';
import type { EditMesh } from './remesh';
import { BOUNDARY, Topology } from './topology';

/** Overlap at which touching films fuse, as a multiple of the mesh edge length */
const FUSE_DEPTH = 1.5;

export interface Contact {
  /** Horizontal unit vector from a to b that best separates them */
  u: [number, number];
  /** Overlap along u. Negative means a gap. */
  depth: number;
  /** Position of the contact plane along u */
  plane: number;
}

/** Best separating direction between two bubbles, searched around the line of centres */
export function findContact(a: Film, b: Film): Contact {
  const [ax, az] = a.center();
  const [bx, bz] = b.center();
  const base = Math.atan2(bz - az, bx - ax);
  let best: Contact = { u: [1, 0], depth: Infinity, plane: 0 };
  let centre = base;
  for (const spread of [0.12, 0.02]) {
    const from = centre;
    for (let i = -5; i <= 5; i++) {
      const angle = from + i * spread;
      const u: [number, number] = [Math.cos(angle), Math.sin(angle)];
      const front = support(a, u[0], u[1]);
      const back = -support(b, -u[0], -u[1]);
      if (front - back < best.depth) {
        best = { u, depth: front - back, plane: (front + back) / 2 };
        centre = angle;
      }
    }
  }
  return best;
}

function support(film: Film, ux: number, uz: number): number {
  let max = -Infinity;
  for (let j = 0; j < film.x.length; j += 3) {
    max = Math.max(max, film.x[j] * ux + film.x[j + 2] * uz);
  }
  return max;
}

/**
 * Fuse two touching films. The overlapping caps are sliced off and replaced by
 * one shared wall, leaving a junction where three films meet.
 * Returns null if the films do not touch cleanly yet.
 */
export function joinFilms(a: Film, b: Film, contact: Contact): EditMesh | null {
  const h = a.edge;
  if (contact.depth < FUSE_DEPTH * h) {
    return null;
  }
  const [ux, uz] = contact.u;
  const left = slice(a, ux, uz, contact.plane);
  // Cut b a little further back so that a strip of real width joins it to the wall.
  const right = slice(b, -ux, -uz, -(contact.plane + 0.8 * h));
  if (!left || !right) {
    return null;
  }

  const mesh = left.mesh;
  const offset = mesh.x.length / 3;
  const regionB = right.region + a.regions;
  mesh.x.push(...right.mesh.x);
  mesh.v.push(...right.mesh.v);
  mesh.liquid.push(...right.mesh.liquid);
  for (const i of right.mesh.triangles) {
    mesh.triangles.push(i + offset);
  }
  for (const l of right.mesh.labels) {
    mesh.labels.push(l === 0 ? 0 : l + a.regions);
  }

  // Both cuts run from waterline to waterline; order them the same way.
  const side = (i: number) => mesh.x[i * 3] * -uz + mesh.x[i * 3 + 2] * ux;
  const orient = (chain: number[]) => (side(chain[0]) < side(chain[chain.length - 1]) ? chain : chain.reverse());
  const p = orient(left.chain);
  const q = orient(right.chain.map((i) => i + offset));

  const point = (i: number) => [mesh.x[i * 3], mesh.x[i * 3 + 1], mesh.x[i * 3 + 2]];
  const first = point(p[0]);
  const last = point(p[p.length - 1]);
  const c = [(first[0] + last[0]) / 2, 0, (first[2] + last[2]) / 2];

  const add = (tris: number[][], label: [number, number], outward: (centroid: number[]) => number[]) => {
    let sum = 0;
    for (const t of tris) {
      const [o, e, f] = t.map(point);
      const s = e.map((n, k) => n - o[k]);
      const w = f.map((n, k) => n - o[k]);
      const n = [s[1] * w[2] - s[2] * w[1], s[2] * w[0] - s[0] * w[2], s[0] * w[1] - s[1] * w[0]];
      const d = outward(o.map((v, k) => (v + e[k] + f[k]) / 3));
      sum += n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
    }
    for (const t of tris) {
      mesh.triangles.push(...(sum > 0 ? t : [t[0], t[2], t[1]]));
      mesh.labels.push(...label);
    }
  };

  // Strip between the cuts, part of b's outer film
  const strip: number[][] = [];
  const dist = (i: number, j: number) => {
    const s = point(i);
    const t = point(j);
    return Math.hypot(s[0] - t[0], s[1] - t[1], s[2] - t[2]);
  };
  for (let i = 0, j = 0; i < p.length - 1 || j < q.length - 1;) {
    const advanceP = j === q.length - 1 || (i < p.length - 1 && dist(p[i + 1], q[j]) < dist(p[i], q[j + 1]));
    strip.push(advanceP ? [p[i], p[i + 1], q[j]] : [p[i], q[j + 1], q[j]]);
    if (advanceP) {
      i++;
    } else {
      j++;
    }
  }
  add(strip, [regionB, 0], (m) => [m[0] - c[0], m[1], m[2] - c[2]]);

  // Half-disc wall: shrinking copies of the cut, closing at the waterline
  const wall: number[][] = [];
  const rings = Math.max(2, Math.round(Math.hypot(first[0] - c[0], first[2] - c[2]) / h));
  let outer = p;
  for (let r = rings - 1; r >= 1; r--) {
    const f = r / rings;
    const inner = p.map((i) => addVertex(mesh, i, c, f));
    for (let i = 0; i < p.length - 1; i++) {
      wall.push([outer[i], outer[i + 1], inner[i]], [outer[i + 1], inner[i + 1], inner[i]]);
    }
    outer = inner;
  }
  const middle = addVertex(mesh, p[0], c, 0);
  for (let i = 0; i < p.length - 1; i++) {
    wall.push([outer[i], outer[i + 1], middle]);
  }
  add(wall, [left.region, regionB], () => [ux, 0, uz]);
  return mesh;
}

function addVertex(mesh: EditMesh, from: number, c: number[], f: number): number {
  for (let k = 0; k < 3; k++) {
    mesh.x.push(c[k] + (mesh.x[from * 3 + k] - c[k]) * f);
    mesh.v.push(mesh.v[from * 3 + k]);
    mesh.liquid.push(k === 0 ? mesh.liquid[from * 3] : 0);
  }
  return mesh.x.length / 3 - 1;
}

/** Remove everything beyond the plane x.u = plane, returning the cut as an ordered vertex chain */
function slice(film: Film, ux: number, uz: number, plane: number) {
  const { x, v, liquid } = film.toEdit();
  const s: number[] = [];
  for (let i = 0; i < film.count; i++) {
    let d = x[i * 3] * ux + x[i * 3 + 2] * uz - plane;
    if (Math.abs(d) < 0.25 * film.edge) {
      x[i * 3] -= ux * d;
      x[i * 3 + 2] -= uz * d;
      d = 0;
    }
    s.push(d);
  }
  const mesh: EditMesh = { x, v, liquid, triangles: [], labels: [] };
  const cuts = new Map<number, number>();
  const cut = (i: number, j: number) => {
    const key = Math.min(i, j) * film.count + Math.max(i, j);
    let m = cuts.get(key);
    if (m === undefined) {
      m = x.length / 3;
      const f = s[i] / (s[i] - s[j]);
      for (let c = 0; c < 3; c++) {
        x.push(x[i * 3 + c] + (x[j * 3 + c] - x[i * 3 + c]) * f);
        v.push(v[i * 3 + c] + (v[j * 3 + c] - v[i * 3 + c]) * f);
        liquid.push(liquid[i * 3 + c] + (liquid[j * 3 + c] - liquid[i * 3 + c]) * f);
      }
      s.push(0);
      cuts.set(key, m);
    }
    return m;
  };

  let region = 0;
  for (let t = 0; t < film.labels.length / 2; t++) {
    const tri = [film.triangles[t * 3], film.triangles[t * 3 + 1], film.triangles[t * 3 + 2]];
    const inner = film.labels[t * 2];
    const outer = film.labels[t * 2 + 1];
    if (tri.some((i) => s[i] > 0)) {
      // Only a single bubble's outer film may be cut.
      if (outer !== 0 || (region !== 0 && region !== inner)) {
        return null;
      }
      region = inner;
    }
    if (!tri.some((i) => s[i] < 0)) {
      continue;
    }
    const poly: number[] = [];
    for (let k = 0; k < 3; k++) {
      const i = tri[k];
      const j = tri[(k + 1) % 3];
      if (s[i] <= 0) {
        poly.push(i);
      }
      if (s[i] * s[j] < 0) {
        poly.push(cut(i, j));
      }
    }
    for (let k = 1; k < poly.length - 1; k++) {
      mesh.triangles.push(poly[0], poly[k], poly[k + 1]);
      mesh.labels.push(inner, outer);
    }
  }
  if (region === 0) {
    return null;
  }

  const topo = new Topology(x.length / 3, Uint32Array.from(mesh.triangles));
  const links = new Map<number, number[]>();
  for (let e = 0; e < topo.kind.length; e++) {
    const a = topo.edges[e * 2];
    const b = topo.edges[e * 2 + 1];
    if (topo.kind[e] !== BOUNDARY || s[a] !== 0 || s[b] !== 0) {
      continue;
    }
    links.set(a, [...(links.get(a) ?? []), b]);
    links.set(b, [...(links.get(b) ?? []), a]);
  }
  const ends = [...links].filter(([, l]) => l.length === 1).map(([i]) => i);
  if (ends.length !== 2 || ends.some((i) => x[i * 3 + 1] > 1e-9)) {
    return null;
  }
  const chain = [ends[0]];
  for (let prev = -1, at = ends[0]; at !== ends[1];) {
    const next = links.get(at)!.find((i) => i !== prev);
    if (next === undefined || chain.length > links.size) {
      return null;
    }
    prev = at;
    at = next;
    chain.push(at);
  }
  // Anything left over means the cut was not one clean arc.
  if (chain.length !== links.size || chain.length < 5) {
    return null;
  }
  return { mesh, chain, region };
}
