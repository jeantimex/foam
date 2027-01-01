/*
 * Small bubbles, which are always half a ball. They cling to the large ones and drift about in groups.
 */

import { INNER } from '../place';
import type { Film } from './film';
import type { Water } from './water';

/** A bubble too small to change shape: always half a ball */
export interface SmallBubble {
  x: number;
  z: number;
  radius: number;
  vx: number;
  vz: number;
  /** 0 to 1, varies the film */
  seed: number;
  /** Radius it is growing to */
  full: number;
}

export const MAX_SMALL = 64;
/** Distance between the middles of two bubbles that share a wall, relative to the sum of their radii */
const SQUEEZE = 0.84;
/** Resistance to drifting, 1/s */
const DRAG = 3.5;
/** Bubbles climb each other's raised water. How strongly, and from how far */
const CLING = 1.1;
const CLING_REACH = 0.16;
/** How firmly a large bubble takes along those that touch it, 1/s */
const CARRY = 14;
/** How quickly a new bubble swells, 1/s */
const GROWTH = 9;
const WAVE_PUSH = 3;
/** How fast a bursting bubble blows away those right beside it */
const BLAST = 1.3;

/** Floating groups: place, then the radii of their bubbles, largest first */
const RAFTS: [number, number, number[]][] = [
  [-2.75, 1.35, [0.38, 0.27, 0.25, 0.22, 0.13]],
  [0.85, 1.75, [0.33, 0.24, 0.13]],
  [3.2, 0.85, [0.3, 0.26, 0.17, 0.09]],
  [-3.3, -0.9, [0.27, 0.22, 0.12, 0.08]],
  [0.25, -2.2, [0.3, 0.22, 0.17, 0.1]],
  [-2.1, -2.9, [0.28, 0.25, 0.2, 0.13, 0.1]],
  [2.9, -2.6, [0.26, 0.2, 0.11]],
];

/** Small bubbles that gather around the large ones and drift about in groups */
export class Foam {
  bubbles: SmallBubble[] = [];

  reset(films: Film[]): void {
    const random = generator(5);
    this.bubbles = [];
    for (const film of films) {
      const [cx, cz] = film.center();
      const count = Math.round(12 * film.radius);
      for (let i = 0; i < count; i++) {
        // Mostly along the sides, in loose groups
        const angle = (i % 2 ? 0 : Math.PI) + (random() - 0.5) * 2.6 + 0.35;
        const radius = 0.028 + 0.13 * random() ** 1.8;
        const d = film.radius + radius + 0.02;
        this.add(cx + Math.cos(angle) * d, cz + Math.sin(angle) * d, radius, random());
      }
    }
    for (const [x, z, radii] of RAFTS) {
      radii.forEach((radius, i) => {
        const angle = i * 2.1 + 3 * x;
        const d = i === 0 ? 0 : (radii[0] + radius) * SQUEEZE;
        this.add(x + Math.cos(angle) * d, z + Math.sin(angle) * d, radius, random());
      });
    }
    // Let them find room.
    for (let i = 0; i < 40; i++) {
      this.separate(films);
    }
  }

  private add(x: number, z: number, radius: number, seed: number): void {
    if (this.bubbles.length < MAX_SMALL) {
      this.bubbles.push({ x, z, radius, vx: 0, vz: 0, seed, full: radius });
    }
  }

  /** Air caught under a collapsing film, which swells into a new bubble */
  trap(x: number, z: number, radius: number, seed: number): void {
    if (this.bubbles.length >= MAX_SMALL) {
      return;
    }
    this.bubbles.push({ x, z, radius: 0.2 * radius, vx: 0, vz: 0, seed, full: radius });
  }

  step(dt: number, films: Film[], water: Water): void {
    const { bubbles } = this;
    const keep = Math.exp(-DRAG * dt);
    const e = 0.06;
    const drift = films.map((film) => film.meanVelocity());
    for (const b of bubbles) {
      b.radius += (b.full - b.radius) * (1 - Math.exp(-GROWTH * dt));
      b.vx += ((water.waveAt(b.x - e, b.z) - water.waveAt(b.x + e, b.z)) / (2 * e)) * WAVE_PUSH * dt;
      b.vz += ((water.waveAt(b.x, b.z - e) - water.waveAt(b.x, b.z + e)) / (2 * e)) * WAVE_PUSH * dt;
      films.forEach((film, f) => {
        const rim = nearestRim(film, b.x, b.z);
        const closeness = Math.exp(-Math.max(0, rim.d - b.radius) / CLING_REACH);
        // Pulled in, and carried along once it is there
        const carried = CARRY * closeness ** 2 * dt;
        b.vx += (drift[f][0] - b.vx) * carried - rim.nx * 2.5 * CLING * closeness * dt;
        b.vz += (drift[f][2] - b.vz) * carried - rim.nz * 2.5 * CLING * closeness * dt;
      });
    }
    for (let i = 0; i < bubbles.length; i++) {
      for (let j = i + 1; j < bubbles.length; j++) {
        const [a, b] = [bubbles[i], bubbles[j]];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz) || 1e-6;
        const gap = d - (a.radius + b.radius) * SQUEEZE;
        if (gap > 5 * CLING_REACH) {
          continue;
        }
        const pull = (CLING * Math.exp(-Math.max(0, gap) / CLING_REACH) * dt) / d;
        // The lighter one does most of the moving.
        const share = b.radius ** 2 / (a.radius ** 2 + b.radius ** 2);
        a.vx += dx * pull * share;
        a.vz += dz * pull * share;
        b.vx -= dx * pull * (1 - share);
        b.vz -= dz * pull * (1 - share);
      }
    }
    const before = bubbles.map((b) => [b.x, b.z]);
    for (const b of bubbles) {
      b.x += b.vx * dt;
      b.z += b.vz * dt;
    }
    for (let i = 0; i < 3; i++) {
      this.separate(films);
    }
    // Being held back takes away speed; being pushed out of the way must not fling a bubble off.
    bubbles.forEach((b, i) => {
      const vx = ((b.x - before[i][0]) / dt) * keep;
      const vz = ((b.z - before[i][1]) / dt) * keep;
      const limit = Math.min(1, 2 / (Math.hypot(vx, vz) || 1));
      b.vx = vx * limit;
      b.vz = vz * limit;
    });
  }

  /** Move overlapping bubbles apart, and out of large bubbles and the basin's walls */
  private separate(films: Film[]): void {
    const { bubbles } = this;
    for (let i = 0; i < bubbles.length; i++) {
      for (let j = i + 1; j < bubbles.length; j++) {
        const [a, b] = [bubbles[i], bubbles[j]];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz) || 1e-6;
        const overlap = (a.radius + b.radius) * SQUEEZE - d;
        if (overlap <= 0) {
          continue;
        }
        const share = b.radius ** 2 / (a.radius ** 2 + b.radius ** 2);
        a.x -= (dx / d) * overlap * share;
        a.z -= (dz / d) * overlap * share;
        b.x += (dx / d) * overlap * (1 - share);
        b.z += (dz / d) * overlap * (1 - share);
      }
    }
    for (const b of bubbles) {
      for (const film of films) {
        const rim = nearestRim(film, b.x, b.z);
        const overlap = b.radius - rim.d;
        if (overlap <= 0) {
          continue;
        }
        b.x += rim.nx * overlap;
        b.z += rim.nz * overlap;
      }
      const limit = INNER - b.radius - 0.02;
      b.x = Math.min(limit, Math.max(-limit, b.x));
      b.z = Math.min(limit, Math.max(-limit, b.z));
    }
  }

  /** Air rushing out of a bubble of this radius */
  blow(x: number, z: number, radius: number): void {
    for (const b of this.bubbles) {
      const d = Math.hypot(b.x - x, b.z - z) || 1e-6;
      const speed = BLAST * Math.exp(-Math.max(0, d - radius) / (0.5 * radius));
      b.vx += ((b.x - x) / d) * speed;
      b.vz += ((b.z - z) / d) * speed;
    }
  }
}

/** Signed distance to a film's outline on the water, negative inside, and the way out */
export function nearestRim(film: Film, px: number, pz: number): { d: number; nx: number; nz: number } {
  const { x, waterline, waterlineIsWall } = film;
  let [best, bx, bz] = [Infinity, 0, 0];
  let inside = false;
  for (let e = 0; e < waterlineIsWall.length; e++) {
    if (waterlineIsWall[e]) {
      continue;
    }
    const a = waterline[e * 2] * 3;
    const b = waterline[e * 2 + 1] * 3;
    const [ax, az] = [x[a], x[a + 2]];
    const [cx, cz] = [x[b], x[b + 2]];
    const dx = cx - ax;
    const dz = cz - az;
    const f = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz + 1e-12)));
    const qx = px - ax - f * dx;
    const qz = pz - az - f * dz;
    const d = qx * qx + qz * qz;
    if (d < best) {
      [best, bx, bz] = [d, qx, qz];
    }
    if (az > pz !== cz > pz && px < ax + ((pz - az) / dz) * dx) {
      inside = !inside;
    }
  }
  const d = Math.sqrt(best) + 1e-9;
  const s = inside ? -1 : 1;
  return { d: d * s, nx: (bx / d) * s, nz: (bz / d) * s };
}

function generator(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
