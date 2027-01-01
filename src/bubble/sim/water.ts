/*
 * The surface of the water: a grid of heights. Bubbles raise it where they touch it, and waves run over it.
 */

import { INNER } from '../place';
import type { Burst } from './burst';
import type { Film } from './film';
import type { SmallBubble } from './foam';

export const CELL = 0.05;
/** Half the width of the water, which the basin's walls enclose */
export const HALF_WIDTH = INNER;
const SIZE = Math.round((2 * HALF_WIDTH) / CELL) + 1;

/** Long-wave speed squared */
export const GRAVITY = 1.44;
/** Surface tension term: short ripples outrun long ones */
export const CAPILLARITY = 0.002;
const VISCOSITY = 0.006;
const DRAG = 0.45;

/** How high still water climbs a film, and how quickly that falls off */
export const CREST = 0.045;
const MENISCUS_WIDTH = 0.12;
/** How far trapped air presses the water down inside a bubble of radius 1 */
const DIMPLE = 0.06;
/** Rounding of the crest, so that its peak does not jump between cells */
const CREST_RADIUS = 0.06;
const CONTACT_WIDTH = 0.16;
/** How fast the rest shape follows the films, 1/s. Filters mesh-scale noise. */
const FOLLOW = 40;

/**
 * Sum of differences with the four neighbours. Nothing crosses the walls, so waves bounce off them.
 */
function laplacian(f: Float32Array, out: Float32Array): void {
  for (let r = 0; r < SIZE; r++) {
    const row = r * SIZE;
    const up = r > 0 ? -SIZE : 0;
    const down = r < SIZE - 1 ? SIZE : 0;
    for (let i = row + 1; i < row + SIZE - 1; i++) {
      out[i] = f[i - 1] + f[i + 1] + f[i + up] + f[i + down] - 4 * f[i];
    }
    out[row] = f[row + 1] + f[row + up] + f[row + down] - 3 * f[row];
    const end = row + SIZE - 1;
    out[end] = f[end - 1] + f[end + up] + f[end + down] - 3 * f[end];
  }
}

/**
 * Height field for the water surface.
 *
 * The films define a rest shape: raised at every waterline, pressed down inside
 * bubbles. Ripples are departures from it, so anything that changes the rest
 * shape (a bubble moving, a wall bursting) sends out waves by itself.
 *   h_tt = laplacian(GRAVITY * e - CAPILLARITY * laplacian(e)),  e = h - rest
 * which moves water around but never creates any.
 */
export class Water {
  readonly size = SIZE;
  readonly height = new Float32Array(SIZE * SIZE);
  readonly rest = new Float32Array(SIZE * SIZE);
  /** 1 at a waterline, fading to 0; used for contact shading */
  readonly contact = new Float32Array(SIZE * SIZE);

  private readonly velocity = new Float32Array(SIZE * SIZE);
  private readonly target = new Float32Array(SIZE * SIZE);
  private readonly distance = new Float32Array(SIZE * SIZE);
  private readonly excess = new Float32Array(SIZE * SIZE);
  private readonly pressure = new Float32Array(SIZE * SIZE);
  private readonly curve = new Float32Array(SIZE * SIZE);

  /** Still water, already settled around the given films */
  settle(films: Film[], small: SmallBubble[] = []): void {
    this.shape(films, [], small);
    this.rest.set(this.target);
    this.height.set(this.target);
    this.velocity.fill(0);
  }

  /** Recompute the rest shape from where the films meet the water */
  shape(films: Film[], bursts: Burst[] = [], small: SmallBubble[] = []): void {
    const { target, distance, contact } = this;
    distance.fill(1e9);
    target.fill(0);
    const reach = MENISCUS_WIDTH * 5;
    // Water clings to a bursting film too, but there is no air left to press it down.
    const all = [
      ...films,
      ...bursts.map((b) => ({ x: b.film.x, waterline: b.waterline, waterlineIsWall: null, radius: 1 })),
    ];
    for (const film of all) {
      const { x } = film;
      const { waterline, waterlineIsWall } = film;
      const crossings = new Map<number, number[]>();
      for (let e = 0; e < waterline.length / 2; e++) {
        const ax = (x[waterline[e * 2] * 3] + HALF_WIDTH) / CELL;
        const az = (x[waterline[e * 2] * 3 + 2] + HALF_WIDTH) / CELL;
        const bx = (x[waterline[e * 2 + 1] * 3] + HALF_WIDTH) / CELL;
        const bz = (x[waterline[e * 2 + 1] * 3 + 2] + HALF_WIDTH) / CELL;
        const pad = reach / CELL;
        const c0 = Math.max(0, Math.ceil(Math.min(ax, bx) - pad));
        const c1 = Math.min(SIZE - 1, Math.floor(Math.max(ax, bx) + pad));
        const r0 = Math.max(0, Math.ceil(Math.min(az, bz) - pad));
        const r1 = Math.min(SIZE - 1, Math.floor(Math.max(az, bz) + pad));
        const dx = bx - ax;
        const dz = bz - az;
        const l2 = dx * dx + dz * dz + 1e-12;
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const f = Math.min(1, Math.max(0, ((c - ax) * dx + (r - az) * dz) / l2));
            const d = (c - ax - f * dx) ** 2 + (r - az - f * dz) ** 2;
            if (d < distance[r * SIZE + c]) {
              distance[r * SIZE + c] = d;
            }
          }
        }
        if (!waterlineIsWall || waterlineIsWall[e]) {
          continue;
        }
        const from = Math.max(0, Math.ceil(Math.min(az, bz)));
        const to = Math.min(SIZE, Math.ceil(Math.max(az, bz)));
        for (let r = from; r < to; r++) {
          const at = ax + ((r - az) / dz) * dx;
          const row = crossings.get(r);
          if (row) {
            row.push(at);
          } else {
            crossings.set(r, [at]);
          }
        }
      }
      // Cells between pairs of crossings are under the bubble
      const depth = DIMPLE / film.radius;
      for (const [r, row] of crossings) {
        row.sort((p, q) => p - q);
        for (let k = 0; k + 1 < row.length; k += 2) {
          const end = Math.min(SIZE - 1, Math.floor(row[k + 1]));
          for (let c = Math.max(0, Math.ceil(row[k])); c <= end; c++) {
            target[r * SIZE + c] = -depth;
          }
        }
      }
    }
    const far = (reach / CELL) ** 2;
    for (let i = 0; i < target.length; i++) {
      if (distance[i] > far) {
        contact[i] = 0;
        continue;
      }
      const d = Math.sqrt(distance[i] * CELL * CELL + CREST_RADIUS ** 2);
      // Exactly 1 at the waterline, so the two sides of the film meet there
      const near = Math.exp((CREST_RADIUS - d) / MENISCUS_WIDTH);
      contact[i] = Math.exp(-d / CONTACT_WIDTH);
      target[i] = CREST * near + target[i] * (1 - near);
    }
    for (const bubble of small) {
      this.shapeSmall(bubble);
    }
  }

  /** Small bubbles raise a lower, narrower crest. The smallest only ride on the water. */
  private shapeSmall({ x, z, radius }: SmallBubble): void {
    if (radius < 1.5 * CELL) {
      return;
    }
    const { target, contact } = this;
    const size = Math.min(1, radius / 0.35);
    const wide = MENISCUS_WIDTH * (0.35 + 0.4 * size);
    const reach = radius + 4 * wide;
    const index = (v: number) => (v + HALF_WIDTH) / CELL;
    for (let r = Math.max(0, Math.ceil(index(z - reach))); r <= Math.min(SIZE - 1, index(z + reach)); r++) {
      for (let c = Math.max(0, Math.ceil(index(x - reach))); c <= Math.min(SIZE - 1, index(x + reach)); c++) {
        const d = Math.hypot(c * CELL - HALF_WIDTH - x, r * CELL - HALF_WIDTH - z) - radius;
        const near = Math.exp(-Math.abs(d) / wide);
        const i = r * SIZE + c;
        const around = d < 0 ? -0.5 * DIMPLE * size : target[i];
        target[i] = Math.max(d < 0 ? -1 : target[i], 0.75 * CREST * size * near + around * (1 - near));
        contact[i] = Math.max(contact[i], Math.exp(-Math.abs(d) / (CONTACT_WIDTH * 0.5)) * 0.7);
      }
    }
  }

  step(dt: number): void {
    const { height, rest, target, velocity, excess, pressure } = this;
    const follow = 1 - Math.exp(-FOLLOW * dt);
    for (let i = 0; i < height.length; i++) {
      rest[i] += (target[i] - rest[i]) * follow;
      excess[i] = height[i] - rest[i];
    }
    const k = 1 / (CELL * CELL);
    laplacian(excess, this.curve);
    // Viscosity smooths vertical velocity by acting through the same operator
    for (let i = 0; i < height.length; i++) {
      pressure[i] = GRAVITY * excess[i] - CAPILLARITY * k * this.curve[i] + VISCOSITY * velocity[i];
    }
    laplacian(pressure, this.curve);
    for (let i = 0; i < height.length; i++) {
      velocity[i] = (velocity[i] + this.curve[i] * k * dt) / (1 + DRAG * dt);
    }
    for (let i = 0; i < height.length; i++) {
      height[i] += velocity[i] * dt;
    }
  }

  /** Dent the surface at a point, pushing the displaced water into a ring around it */
  drop(x: number, z: number, depth = 0.16, radius = 0.13): void {
    const wide = 2;
    const reach = Math.ceil((radius * wide * 3) / CELL);
    const col = Math.round((x + HALF_WIDTH) / CELL);
    const row = Math.round((z + HALF_WIDTH) / CELL);
    for (let r = Math.max(1, row - reach); r <= Math.min(SIZE - 2, row + reach); r++) {
      for (let c = Math.max(1, col - reach); c <= Math.min(SIZE - 2, col + reach); c++) {
        const d2 = ((c * CELL - HALF_WIDTH - x) ** 2 + (r * CELL - HALF_WIDTH - z) ** 2) / (2 * radius * radius);
        const ring = Math.exp(-d2 / (wide * wide)) / (wide * wide);
        this.height[r * SIZE + c] -= depth * (Math.exp(-d2) - ring);
      }
    }
  }

  /** Air rushing out of a bubble presses the water down where it stood, and heaves it up in a ring around it */
  puff(x: number, z: number, radius: number, speed: number): void {
    const profile = new Float32Array(SIZE * SIZE);
    let sum = 0;
    for (let r = 0; r < SIZE; r++) {
      for (let c = 0; c < SIZE; c++) {
        const d = Math.hypot(c * CELL - HALF_WIDTH - x, r * CELL - HALF_WIDTH - z) / radius;
        const p = Math.exp(-(((d - 1.08) / 0.16) ** 2)) - 0.45 * Math.exp(-((d / 0.75) ** 4));
        profile[r * SIZE + c] = p;
        sum += p;
      }
    }
    // Spread what is left over, so that no water is made or lost.
    const mean = sum / profile.length;
    for (let i = 0; i < profile.length; i++) {
      this.velocity[i] += speed * (profile[i] - mean);
    }
  }

  /** Height of passing waves above the rest shape */
  waveAt(x: number, z: number): number {
    return this.sample(x, z, (i) => this.height[i] - this.rest[i]);
  }

  heightAt(x: number, z: number): number {
    return this.sample(x, z, (i) => this.height[i]);
  }

  private sample(x: number, z: number, e: (i: number) => number): number {
    const c = (x + HALF_WIDTH) / CELL;
    const r = (z + HALF_WIDTH) / CELL;
    const c0 = Math.floor(c);
    const r0 = Math.floor(r);
    if (c0 < 0 || r0 < 0 || c0 >= SIZE - 1 || r0 >= SIZE - 1) {
      return 0;
    }
    const i = r0 * SIZE + c0;
    const fc = c - c0;
    const fr = r - r0;
    return (e(i) * (1 - fc) + e(i + 1) * fc) * (1 - fr) + (e(i + SIZE) * (1 - fc) + e(i + SIZE + 1) * fc) * fr;
  }

  /** Average slope of passing waves under a film: its outline integral divided by its footprint */
  slopeUnder(film: Film): [number, number] {
    const { x, waterline, waterlineIsWall } = film;
    const [cx, cz] = film.center();
    let gx = 0;
    let gz = 0;
    let footprint = 0;
    for (let e = 0; e < waterlineIsWall.length; e++) {
      if (waterlineIsWall[e]) {
        continue;
      }
      const a = waterline[e * 2] * 3;
      const b = waterline[e * 2 + 1] * 3;
      const mx = (x[a] + x[b]) / 2 - cx;
      const mz = (x[a + 2] + x[b + 2]) / 2 - cz;
      let nx = x[b + 2] - x[a + 2];
      let nz = x[a] - x[b];
      const outward = nx * mx + nz * mz;
      if (outward < 0) {
        [nx, nz] = [-nx, -nz];
      }
      footprint += Math.abs(outward) / 2;
      const w = this.waveAt(mx + cx, mz + cz);
      gx += w * nx;
      gz += w * nz;
    }
    return [gx / footprint, gz / footprint];
  }
}
