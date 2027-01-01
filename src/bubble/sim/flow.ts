/*
 * How liquid swirls and drains within a film. Its thickness gives the colours.
 */

import type { Film } from './film';
import { LARGE_LAYERS, SMALL_LAYERS } from './layers';
import { INTERIOR } from './topology';

/** Thickest film, in nanometres. Thickness is stored as a fraction of this. */
export const MAX_THICKNESS = 1100;
/** Weight of thick film against thin: what makes it sink and roll */
const WEIGHT = 7;
/** Downward creep of the film per unit thickness squared */
const DRAINAGE = 0.025;
/**
 * Near the waterline the bath feeds thick film in some places and, in others,
 * swaps it for thin film, which is lighter and rises in plumes. This is how real
 * bubbles thin from the top ("marginal regeneration").
 */
const BATH_THICK = 1;
const BATH_THIN = 0.7;
const BATH_RATE = 2.2;
const BATH_HEIGHT = 0.16;
/** Share of the waterline giving off thin film, and the size of each patch */
const PLUME_SHARE = 0.3;
const PLUME_SIZE = 0.3;
/** Air currents that keep the film stirring, and friction that calms it */
const STIR = 1.1;
const FRICTION = 0.35;
/** Smoothing of vorticity between neighbours, 1/s */
const VORTICITY_SPREAD = 1.5;
const SOLVER_STEPS = 8;
/** Half the cotangent weight sum of an edge between two equilateral triangles */
const EDGE_WEIGHT = 1 / Math.sqrt(3);

export interface FlowOptions {
  drainage?: boolean;
  stir?: boolean;
}

/** Width of each blob of the starting pattern, for a dome of radius 1 */
const BLOB = 0.105;

/** Thin at the top, thick at the foot, in wavy layers. Small bubbles start with a different pattern. */
export function initialThickness(x: number, y: number, z: number, radius: number): number {
  const layers = radius > 0.9 ? LARGE_LAYERS : SMALL_LAYERS;
  const length = Math.hypot(x, y, z) || 1;
  let sum = 0;
  let total = 1e-30;
  for (let i = 0; i < layers.length; i++) {
    // Blob centres follow a golden-angle spiral down the dome.
    const h = (i + 0.5) / layers.length;
    const ring = Math.sqrt(1 - h * h);
    const turn = i * 2.39996;
    const d2 =
      (x / length - ring * Math.sin(turn)) ** 2 + (y / length - h) ** 2 + (z / length - ring * Math.cos(turn)) ** 2;
    const w = Math.exp(-d2 / (2 * BLOB * BLOB));
    sum += w * layers[i];
    total += w;
  }
  return clamp(sum / total);
}

/** Whether the waterline is giving off thin film here. Patches wander and come and go. */
function plume(x: number, z: number, time: number): boolean {
  const k = Math.PI / PLUME_SIZE;
  const n =
    Math.sin(k * x + 1.1 * time) * Math.cos(k * z - 0.8 * time) +
    0.6 * Math.sin(0.57 * k * (x + z) - 1.7 * time) +
    0.4 * Math.cos(1.63 * k * (x - z) + 0.9 * time);
  return n > 1.1 * (1 - 2 * PLUME_SHARE);
}

const clamp = (t: number) => Math.min(1, Math.max(0.01, t));

/**
 * Move liquid around within the film for one time step.
 *
 * The swirl is an incompressible 2D flow living on the curved film, described by
 * its vorticity w. A stream function s with laplacian(s) = w gives the flow: the
 * amount crossing between two vertices is the difference of s on either side,
 * which cannot create or destroy liquid. Drainage is a separate downhill creep.
 */
export function stepFlow(film: Film, dt: number, time: number, options: FlowOptions = {}): void {
  const { count, x, triangles, topology, thickness, vorticity, stream, area } = film;
  const { edges, kind, rank, triangleEdges } = topology;
  const edgeCount = kind.length;
  const mass = new Float64Array(count);
  const torque = new Float64Array(count);
  const gradH = new Float64Array(count * 3);
  const gradW = new Float64Array(count * 3);

  // Effective gravity: shaking the bubble leaves the heavy parts behind.
  const v = film.meanVelocity();
  const gravity = [0, WEIGHT, 0];
  for (const c of [0, 2]) {
    gravity[c] = Math.max(-WEIGHT, Math.min(WEIGHT, (v[c] - film.lastVelocity[c]) / dt));
  }
  film.lastVelocity = v;

  for (let t = 0; t < triangles.length; t += 3) {
    const ia = triangles[t],
      ib = triangles[t + 1],
      ic = triangles[t + 2];
    const a = ia * 3,
      b = ib * 3,
      c = ic * 3;
    const ux = x[b] - x[a],
      uy = x[b + 1] - x[a + 1],
      uz = x[b + 2] - x[a + 2];
    const wx = x[c] - x[a],
      wy = x[c + 1] - x[a + 1],
      wz = x[c + 2] - x[a + 2];
    let nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nz = ux * wy - uy * wx;
    const double = Math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-30;
    nx /= double;
    ny /= double;
    nz /= double;
    // Gradient of a linear function: (n x u) * (f_c - f_a) - (n x w) * (f_b - f_a), over twice the area
    const px = ny * uz - nz * uy,
      py = nz * ux - nx * uz,
      pz = nx * uy - ny * ux;
    const qx = ny * wz - nz * wy,
      qy = nz * wx - nx * wz,
      qz = nx * wy - ny * wx;
    const hb = thickness[ib] - thickness[ia],
      hc = thickness[ic] - thickness[ia];
    const wb = vorticity[ib] - vorticity[ia],
      wc = vorticity[ic] - vorticity[ia];
    // These are already multiplied by a third of the triangle area.
    const hx = (px * hc - qx * hb) / 6,
      hy = (py * hc - qy * hb) / 6,
      hz = (pz * hc - qz * hb) / 6;
    const vx = (px * wc - qx * wb) / 6,
      vy = (py * wc - qy * wb) / 6,
      vz = (pz * wc - qz * wb) / 6;
    const mean = (thickness[ia] + thickness[ib] + thickness[ic]) / 3 + 0.15;
    // Curl of the weight: -n . (grad h x g) / h
    const twist =
      -(
        hx * (gravity[1] * nz - gravity[2] * ny) +
        hy * (gravity[2] * nx - gravity[0] * nz) +
        hz * (gravity[0] * ny - gravity[1] * nx)
      ) / mean;
    for (const i of [ia, ib, ic]) {
      mass[i] += double / 6;
      torque[i] += twist;
      const j = i * 3;
      gradH[j] += hx;
      gradH[j + 1] += hy;
      gradH[j + 2] += hz;
      gradW[j] += vx;
      gradW[j + 1] += vy;
      gradW[j + 2] += vz;
    }
  }

  const spread = new Float64Array(count);
  const links = new Float64Array(count);
  for (let e = 0; e < edgeCount; e++) {
    const a = edges[e * 2],
      b = edges[e * 2 + 1];
    const d = vorticity[b] - vorticity[a];
    spread[a] += d;
    spread[b] -= d;
    links[a]++;
    links[b]++;
  }
  const minMass = (0.25 * area) / count;
  const [cx, cz] = film.center();
  const calm = Math.exp(-FRICTION * dt);
  for (let i = 0; i < count; i++) {
    mass[i] = Math.max(mass[i], minMass);
    for (let j = i * 3; j < i * 3 + 3; j++) {
      gradH[j] /= mass[i];
      gradW[j] /= mass[i];
    }
    const px = x[i * 3] - cx,
      py = x[i * 3 + 1],
      pz = x[i * 3 + 2] - cz;
    const stir =
      options.stir === false
        ? 0
        : STIR *
          (Math.sin(3.1 * px + 0.9 * time + 1.5 * py) * Math.cos(2.7 * pz - 0.7 * time) +
            Math.sin(4.3 * py - 1.1 * time + 2.2 * pz) * Math.cos(3.7 * px + 0.5 * time));
    vorticity[i] += dt * (torque[i] / mass[i] + stir + (VORTICITY_SPREAD * spread[i]) / links[i]);
    vorticity[i] *= calm;
    if (rank[i] > 0) {
      vorticity[i] = 0;
    }
  }
  solveStream(film, mass);

  // Liquid crossing between the cells of each edge's two ends
  const flux = new Float64Array(edgeCount);
  for (let t = 0; t < triangles.length; t += 3) {
    const s = (stream[triangles[t]] + stream[triangles[t + 1]] + stream[triangles[t + 2]]) / 3;
    for (let k = 0; k < 3; k++) {
      const e = triangleEdges[t + k];
      flux[e] += edges[e * 2] === triangles[t + k] ? -s : s;
    }
  }

  const leaving = new Float64Array(count);
  for (let e = 0; e < edgeCount; e++) {
    leaving[flux[e] > 0 ? edges[e * 2] : edges[e * 2 + 1]] += Math.abs(flux[e]);
  }
  let busiest = 0;
  for (let i = 0; i < count; i++) {
    busiest = Math.max(busiest, leaving[i] / mass[i]);
  }
  const parts = Math.min(4, Math.max(1, Math.ceil((busiest * dt) / 0.6)));
  const h = Math.min(dt / parts, 0.9 / (busiest + 1e-9));
  for (let p = 0; p < parts; p++) {
    advect(film, thickness, gradH, flux, mass, h);
    advect(film, vorticity, gradW, flux, mass, h);
  }

  if (options.drainage !== false) {
    const change = new Float64Array(count);
    for (let e = 0; e < edgeCount; e++) {
      const a = edges[e * 2],
        b = edges[e * 2 + 1];
      const drop = x[a * 3 + 1] - x[b * 3 + 1];
      const up = thickness[drop > 0 ? a : b];
      const q = EDGE_WEIGHT * DRAINAGE * up * up * up * drop * (kind[e] === INTERIOR ? 1 : 0.5);
      change[a] -= q;
      change[b] += q;
    }
    for (let i = 0; i < count; i++) {
      thickness[i] += (change[i] / mass[i]) * dt;
      const y = x[i * 3 + 1] / BATH_HEIGHT;
      if (y >= 1) {
        continue;
      }
      const goal = plume(x[i * 3] - cx, x[i * 3 + 2] - cz, time) ? BATH_THIN : BATH_THICK;
      thickness[i] += (goal - thickness[i]) * (1 - Math.exp(-BATH_RATE * (1 - y) * dt));
    }
  }
  for (let i = 0; i < count; i++) {
    thickness[i] = clamp(thickness[i]);
  }
}

/** Second-order upwind transport with a limiter: keeps streaks sharp without overshoot */
function advect(
  film: Film,
  field: Float64Array,
  grad: Float64Array,
  flux: Float64Array,
  mass: Float64Array,
  dt: number,
): void {
  const { x } = film;
  const { edges } = film.topology;
  const change = new Float64Array(film.count);
  for (let e = 0; e < flux.length; e++) {
    const f = flux[e];
    if (f === 0) {
      continue;
    }
    const a = edges[e * 2],
      b = edges[e * 2 + 1];
    const from = f > 0 ? a : b;
    const to = f > 0 ? b : a;
    const i = from * 3,
      j = to * 3;
    const ahead = field[to] - field[from];
    const behind =
      2 * (grad[i] * (x[j] - x[i]) + grad[i + 1] * (x[j + 1] - x[i + 1]) + grad[i + 2] * (x[j + 2] - x[i + 2])) - ahead;
    let value = field[from];
    if (ahead * behind > 0) {
      const r = behind / ahead;
      const limit = Math.min(2 * r, (1 + r) / 2, 2);
      value += 0.5 * limit * ahead * Math.max(0, 1 - (Math.abs(f) * dt) / mass[from]);
    }
    change[a] -= f * value;
    change[b] += f * value;
  }
  for (let i = 0; i < change.length; i++) {
    field[i] += (change[i] / mass[i]) * dt;
  }
}

/** A few conjugate gradient steps on laplacian(s) = w, starting from the last answer. s = 0 on every curve. */
function solveStream(film: Film, mass: Float64Array): void {
  const { count, stream, vorticity } = film;
  const { edges, rank, kind } = film.topology;
  const apply = (p: Float64Array, out: Float64Array) => {
    out.fill(0);
    for (let e = 0; e < kind.length; e++) {
      const a = edges[e * 2],
        b = edges[e * 2 + 1];
      const d = EDGE_WEIGHT * (p[a] - p[b]);
      out[a] += d;
      out[b] -= d;
    }
    for (let i = 0; i < count; i++) {
      if (rank[i] > 0) {
        out[i] = 0;
      }
    }
  };
  for (let i = 0; i < count; i++) {
    if (rank[i] > 0) {
      stream[i] = 0;
    }
  }
  const r = new Float64Array(count);
  const q = new Float64Array(count);
  apply(stream, q);
  let rr = 0;
  for (let i = 0; i < count; i++) {
    r[i] = rank[i] > 0 ? 0 : -vorticity[i] * mass[i] - q[i];
    rr += r[i] * r[i];
  }
  const p = r.slice();
  for (let k = 0; k < SOLVER_STEPS && rr > 1e-16; k++) {
    apply(p, q);
    let pq = 0;
    for (let i = 0; i < count; i++) {
      pq += p[i] * q[i];
    }
    const alpha = rr / (pq || 1e-30);
    let next = 0;
    for (let i = 0; i < count; i++) {
      stream[i] += alpha * p[i];
      r[i] -= alpha * q[i];
      next += r[i] * r[i];
    }
    const beta = next / rr;
    rr = next;
    for (let i = 0; i < count; i++) {
      p[i] = r[i] + beta * p[i];
    }
  }
}
