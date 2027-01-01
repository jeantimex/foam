/*
 * Drops in the air, and where they hit the water.
 */

import { INNER, RIM } from '../place';
import type { Water } from './water';

export const MAX_DROPS = 2048;
export const MAX_IMPACTS = 2048;
/** Faster than the waves' own gravity would have it, or drops would seem to float */
const GRAVITY = 11;
const AIR_DRAG = 1.2;
/** Smaller drops leave only a fine ring, which is drawn but not simulated */
const WAVE_SIZE = 0.016;

/** Drops in flight */
export class Spray {
  /** x, y, z and radius of each drop */
  readonly drops = new Float32Array(MAX_DROPS * 4);
  private readonly velocity = new Float32Array(MAX_DROPS * 3);
  count = 0;
  /** x, z, time and drop radius of the latest hits on the water */
  readonly impacts = new Float32Array(MAX_IMPACTS * 4);
  impactCount = 0;
  private nextImpact = 0;
  private seed = 1;

  clear(): void {
    this.count = 0;
    this.impactCount = 0;
    this.nextImpact = 0;
    this.seed = 1;
  }

  /** The same sequence after every reset, so that runs can be repeated */
  random(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 2 ** 32;
  }

  add(place: number[], velocity: number[], radius: number): void {
    if (this.count === MAX_DROPS) {
      return;
    }
    this.drops.set([...place, radius], this.count * 4);
    this.velocity.set(velocity, this.count * 3);
    this.count++;
  }

  step(dt: number, water: Water, time: number): void {
    const { drops, velocity } = this;
    const keep = 1 - AIR_DRAG * dt;
    for (let i = this.count - 1; i >= 0; i--) {
      const p = i * 4;
      const v = i * 3;
      velocity[v + 1] -= GRAVITY * dt;
      for (let c = 0; c < 3; c++) {
        velocity[v + c] *= keep;
        drops[p + c] += velocity[v + c] * dt;
      }
      const [x, y, z, radius] = drops.subarray(p, p + 4);
      const inside = Math.abs(x) < INNER && Math.abs(z) < INNER;
      if (inside ? y > water.heightAt(x, z) : y > RIM) {
        continue;
      }
      if (inside) {
        this.impacts.set([x, z, time, radius], this.nextImpact * 4);
        this.nextImpact = (this.nextImpact + 1) % MAX_IMPACTS;
        this.impactCount = Math.min(this.impactCount + 1, MAX_IMPACTS);
        if (radius > WAVE_SIZE) {
          water.drop(x, z, radius, 0.05 + radius);
        }
      }
      // The last drop takes the place of this one.
      this.count--;
      drops.copyWithin(p, this.count * 4, this.count * 4 + 4);
      velocity.copyWithin(v, this.count * 3, this.count * 3 + 3);
    }
  }
}
