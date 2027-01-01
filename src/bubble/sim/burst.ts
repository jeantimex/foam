/*
 * A bubble that bursts: a hole eats the film, and the film turns into drops.
 */

import { Film } from './film';
import type { EditMesh } from './remesh';
import type { Spray } from './spray';
import type { Water } from './water';
import { CREST } from './water';

/** Drops thrown off by a whole bubble */
const DROPS = 850;
/** Speed of the edge at the usual tension, in radii of a unit bubble per second. The hole crosses it in an eighth of a second. */
const SPEED = 17;
const USUAL_TENSION = 6.5;
/** The hole runs ahead where the film is thin, and lags where it is thick. 0 makes it a perfect circle. */
const RAGGED = 0.3;

/**
 * Film being eaten by a growing hole.
 *
 * Nothing holds the film's edge back any more, so its tension pulls it in. It picks up all liquid on its
 * way, which keeps its speed constant and proportional to sqrt(tension) (Taylor 1959, Culick 1960). The
 * film ahead does not notice until the edge arrives, so it stays where it was. The edge breaks up into drops
 * that for a moment still draw the shape of the bubble.
 */
export class Burst {
  readonly film: Film;
  /** How far the edge has to run to reach each vertex */
  readonly reach: Float64Array;
  /** How far it has run */
  front = 0;
  private readonly end: number;
  /** Vertices in the order the edge meets them */
  private readonly order: Uint32Array;
  private passed = 0;
  /** Waterline edges that the hole has not reached */
  waterline: Uint32Array;

  constructor(
    patch: EditMesh,
    edge: number,
    readonly origin: [number, number, number],
    readonly radius: number,
    private readonly tension: number,
  ) {
    this.film = new Film(patch, [0], edge);
    // A film puts every open edge on the water, but this one may also end where it met another.
    const x = this.film.x;
    x.set(patch.x);
    const { thickness, count } = this.film;
    const mean = thickness.reduce((a, b) => a + b, 0) / count;
    this.reach = new Float64Array(count);
    for (let i = 0; i < count; i++) {
      const d = Math.hypot(x[i * 3] - origin[0], x[i * 3 + 1] - origin[1], x[i * 3 + 2] - origin[2]);
      // Along the surface rather than straight through the air
      const arc = 2 * radius * Math.asin(Math.min(1, d / (2 * radius))) + Math.max(0, d - 2 * radius);
      const lag = Math.min(1, Math.max(-1, thickness[i] / mean - 1));
      this.reach[i] = arc * (1 + RAGGED * lag);
    }
    this.order = Uint32Array.from(this.reach.keys()).sort((a, b) => this.reach[a] - this.reach[b]);
    this.end = this.reach[this.order[count - 1]];
    this.waterline = this.film.waterline;
    this.trimWaterline();
    this.film.updateNormals();
  }

  get done(): boolean {
    return this.front > this.end;
  }

  private get speed(): number {
    return SPEED * Math.sqrt(this.tension / USUAL_TENSION);
  }

  step(dt: number, spray: Spray, water: Water): void {
    const { speed, film, origin } = this;
    this.front += speed * dt;
    const { x, normals, count } = film;
    for (; this.passed < count && this.reach[this.order[this.passed]] <= this.front; this.passed++) {
      const i = this.order[this.passed] * 3;
      // At the waterline all that is left splashes down.
      if (spray.random() > (x[i + 1] === 0 ? 1 : DROPS / count)) {
        continue;
      }
      const n = [normals[i], normals[i + 1], normals[i + 2]];
      const away = [0, 1, 2].map((c) => x[i + c] - origin[c]);
      const up = away[0] * n[0] + away[1] * n[1] + away[2] * n[2];
      const along = away.map((a, c) => a - up * n[c]);
      const length = Math.hypot(...along) || 1;
      // Few are large. Small ones are flung further.
      const big = spray.random() ** 3;
      const forward = 0.5 * spray.random();
      const out = 0.1 + (1.2 - 0.6 * big) * spray.random() ** 2;
      const lift = (CREST + water.waveAt(x[i], x[i + 2])) * Math.exp(-4 * x[i + 1]);
      const size = 0.005 + 0.023 * big;
      spray.add(
        [x[i], x[i + 1] + lift + size, x[i + 2]],
        [0, 1, 2].map(
          (c) => (along[c] / length) * forward + n[c] * out + 0.5 * (spray.random() - 0.5) + (c === 1 ? 0.45 : 0),
        ),
        size,
      );
    }
    this.trimWaterline();
  }

  private trimWaterline(): void {
    const { x } = this.film;
    const wet = (i: number) => x[i * 3 + 1] === 0 && this.reach[i] > this.front;
    const keep: number[] = [];
    for (let e = 0; e < this.waterline.length; e += 2) {
      const [a, b] = [this.waterline[e], this.waterline[e + 1]];
      if (wet(a) && wet(b)) {
        keep.push(a, b);
      }
    }
    if (keep.length < this.waterline.length) {
      this.waterline = Uint32Array.from(keep);
    }
  }
}
