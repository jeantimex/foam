/*
 * Everything that moves: bubbles, water and drops, and what they do to each other. Runs on the CPU.
 */

import { INNER } from '../place';
import { Burst } from './burst';
import { createDome } from './dome';
import { Film, type FilmParams } from './film';
import { stepFlow } from './flow';
import { Foam, type SmallBubble } from './foam';
import { findContact, joinFilms } from './join';
import { Spray } from './spray';
import { Water } from './water';

export const SUBSTEP = 1 / 480;
/** Waves run faster in a tighter film. Above this tension a whole substep overshoots, and the film shreds. */
const MAX_TENSION = 7;
const MAX_FRAME = 1 / 30;
/** Resistance to drifting across the water, 1/s */
const WATER_DRAG = 1.5;
/** Bubbles are pushed back when they come closer to a wall than this */
const WALL_GAP = 0.35;
const WALL_PUSH = 9;
/** Pull between floating bubbles, which each dimple the water around them */
const ATTRACTION = 11;
/** Seconds a shared wall lasts before it drains thin enough to burst */
const WALL_LIFETIME = 2.3;
/** Water moves slowly enough to step less often than the films */
const WATER_INTERVAL = 4;
/** Substeps between updates of the water's rest shape */
const SHAPE_INTERVAL = 8;
/** Substeps between updates of the flow within the films */
const FLOW_INTERVAL = 8;
/** How strongly bubbles slide down passing waves, and the most they can be pushed */
const WAVE_PUSH = 8;
const MAX_WAVE_PUSH = 2;
/** Speed of the water under the air that rushes out of a bursting bubble */
const PUFF = 0.55;

/** Rings per large dome. The smaller of the two has 80% as many. */
export const BUBBLE_QUALITY = {
  lite: { rings: 19, foamRings: 6, rippleSize: 512 },
  low: { rings: 22, foamRings: 7, rippleSize: 640 },
  medium: { rings: 25, foamRings: 8, rippleSize: 768 },
  high: { rings: 28, foamRings: 9, rippleSize: 896 },
  ultra: { rings: 31, foamRings: 10, rippleSize: 1024 },
};

export class World {
  films: Film[] = [];
  /** Films on their way out */
  bursts: Burst[] = [];
  readonly spray = new Spray();
  readonly foam = new Foam();
  readonly water = new Water();
  params: FilmParams = { tension: 6.5, damping: 1.6, viscosity: 0.01 };
  autoMerge = true;
  private accumulator = 0;
  private wallAge = 0;
  private substep = 0;
  time = 0;

  constructor(readonly detail: keyof typeof BUBBLE_QUALITY) {
    this.reset();
  }

  get hasWall(): boolean {
    return this.films.some((f) => f.regions > 1);
  }

  reset(): void {
    this.accumulator = 0;
    this.wallAge = 0;
    this.bursts = [];
    this.spray.clear();
    // Keep the edge lengths similar so the two meshes join cleanly.
    const { rings } = BUBBLE_QUALITY[this.detail];
    this.films = [spawn(1, rings, -1.235, 0, 1.01, 0.3), spawn(0.8, Math.round(0.8 * rings), 1.78, -0.15, 0.99, -0.36)];
    this.foam.reset(this.films);
    this.water.settle(this.films, this.foam.bubbles);
  }

  breakWalls(): void {
    for (const film of this.films) {
      film.breakWalls();
    }
    this.wallAge = 0;
  }

  /** Burst a film at one of its triangles. Between two bubbles only their shared wall goes. */
  pop(film: Film, triangle: number): void {
    const [region, beyond] = film.labels.subarray(triangle * 2, triangle * 2 + 2);
    if (beyond !== 0) {
      film.breakWalls();
      return;
    }
    const corners = film.triangles.subarray(triangle * 3, triangle * 3 + 3);
    const origin = [0, 1, 2].map((c) => corners.reduce((sum, i) => sum + film.x[i * 3 + c] / 3, 0));
    const radius = Math.cbrt((3 * film.restVolumes[region - 1]) / (2 * Math.PI));
    const isLast = film.regions === 1;
    const patch = film.releaseRegion(region);
    const middle = footprint(patch.x);
    this.water.puff(...middle, radius, PUFF);
    this.foam.blow(...middle, radius);
    if (isLast) {
      this.films.splice(this.films.indexOf(film), 1);
    }
    this.bursts.push(new Burst(patch, film.edge, origin as [number, number, number], radius, this.params.tension));
  }

  /** A collapsing film folds over some air, and leaves one or two tiny bubbles where it stood */
  private leaveBubbles(burst: Burst): void {
    const { spray, foam } = this;
    const [x, z] = footprint(Array.from(burst.film.x));
    const count = spray.random() < 0.4 ? 1 : 2;
    const turn = spray.random() * 2 * Math.PI;
    for (let i = 0; i < count; i++) {
      const angle = turn + i * (1.6 + 2 * spray.random());
      const d = burst.radius * (0.25 + 0.45 * spray.random());
      const radius = (0.03 + 0.025 * spray.random()) * Math.min(1, burst.radius);
      foam.trap(x + Math.cos(angle) * d, z + Math.sin(angle) * d, radius, spray.random());
    }
  }

  /** Burst one of the small bubbles */
  popSmall(bubble: SmallBubble): void {
    const { bubbles } = this.foam;
    bubbles.splice(bubbles.indexOf(bubble), 1);
    const { x, z, radius } = bubble;
    const { spray } = this;
    const count = Math.ceil(90 * radius);
    for (let i = 0; i < count; i++) {
      // Evenly over half a ball
      const up = (i + 0.5) / count;
      const side = Math.sqrt(1 - up * up);
      const n = [side * Math.cos(i * 2.4), up, side * Math.sin(i * 2.4)];
      const speed = 0.3 + 0.6 * spray.random();
      const size = 0.004 + 0.03 * radius * spray.random() ** 2;
      spray.add(
        [x + n[0] * radius, n[1] * radius + 0.03, z + n[2] * radius],
        n.map((c) => c * speed),
        size,
      );
    }
    this.water.drop(x, z, 0.15 * radius, 0.05 + 0.5 * radius);
  }

  /** Burst the smallest of the large bubbles at its top, where the liquid drains away first */
  popNext(): void {
    let [film, region, air] = [this.films[0], 1, Infinity];
    for (const f of this.films) {
      f.restVolumes.forEach((v, r) => {
        if (v < air) {
          [film, region, air] = [f, r + 1, v];
        }
      });
    }
    if (!film) {
      return;
    }
    let top = 0;
    let highest = -Infinity;
    for (let t = 0; t < film.labels.length / 2; t++) {
      if (film.labels[t * 2] !== region || film.labels[t * 2 + 1] !== 0) {
        continue;
      }
      const sum = [0, 1, 2].reduce((s, k) => s + film.x[film.triangles[t * 3 + k] * 3 + 1], 0);
      if (sum > highest) {
        [top, highest] = [t, sum];
      }
    }
    this.pop(film, top);
  }

  /**
   * Simulate forward. If that takes longer than the budget, the rest is dropped:
   * time runs slightly slow for a moment instead of falling further behind.
   */
  advance(seconds: number, budgetMs = Infinity): void {
    const start = performance.now();
    // Lite's longer edges let waves travel twice as far per step. Keep the water and drops on their own clocks.
    const filmInterval = this.detail === 'lite' ? 2 : 1;
    this.accumulator += Math.min(seconds, MAX_FRAME);
    while (this.accumulator >= SUBSTEP) {
      if (performance.now() - start > budgetMs) {
        this.accumulator = 0;
        break;
      }
      this.accumulator -= SUBSTEP;
      this.substep++;
      if (this.substep % filmInterval === 0) {
        this.driveBubbles();
        this.stepFilms(filmInterval);
      }
      if (this.substep % WATER_INTERVAL === 0) {
        if (this.substep % SHAPE_INTERVAL === 0) {
          this.water.shape(this.films, this.bursts, this.foam.bubbles);
        }
        this.water.step(SUBSTEP * WATER_INTERVAL);
      }
      for (const burst of this.bursts) {
        burst.step(SUBSTEP, this.spray, this.water);
      }
      if (this.bursts.some((b) => b.done)) {
        for (const b of this.bursts) {
          if (b.done) {
            this.leaveBubbles(b);
          }
        }
        this.bursts = this.bursts.filter((b) => !b.done);
      }
      this.time += SUBSTEP;
      this.spray.step(SUBSTEP, this.water, this.time);
      // Offset from remeshing, which shares this interval, to spread the load
      if (this.substep % FLOW_INTERVAL === FLOW_INTERVAL / 2) {
        for (const film of this.films) {
          stepFlow(film, SUBSTEP * FLOW_INTERVAL, this.time);
        }
        this.foam.step(SUBSTEP * FLOW_INTERVAL, this.films, this.water);
      }
      this.wallAge = this.hasWall ? this.wallAge + SUBSTEP : 0;
      if (this.autoMerge && this.wallAge > WALL_LIFETIME) {
        this.breakWalls();
      }
    }
  }

  private stepFilms(interval: number): void {
    const { tension, damping, viscosity } = this.params;
    // Wave speed goes with the square root of tension.
    const parts = Math.max(1, Math.ceil(Math.sqrt(tension / MAX_TENSION)));
    const params = { tension, damping, viscosity: (viscosity * interval) / parts };
    for (const film of this.films) {
      for (let i = 0; i < parts; i++) {
        film.step((SUBSTEP * interval) / parts, params, interval);
      }
    }
  }

  /** Water drag, bounds, mutual attraction and joining on contact */
  private driveBubbles(): void {
    for (const f of this.films) {
      const [vx, , vz] = f.meanVelocity();
      const [low, high] = f.extent();
      const back = [0, 1].map(
        (a) => WALL_PUSH * (Math.max(0, WALL_GAP - INNER - low[a]) - Math.max(0, high[a] + WALL_GAP - INNER)),
      );
      const [sx, sz] = this.water.slopeUnder(f);
      const wave = Math.min(WAVE_PUSH, MAX_WAVE_PUSH / (Math.hypot(sx, sz) || 1));
      f.push[0] = -vx * WATER_DRAG + back[0] - sx * wave;
      f.push[1] = -vz * WATER_DRAG + back[1] - sz * wave;
    }
    for (let i = 0; i < this.films.length; i++) {
      for (let j = i + 1; j < this.films.length; j++) {
        const a = this.films[i];
        const b = this.films[j];
        const [ax, az] = a.center();
        const [bx, bz] = b.center();
        const d = Math.hypot(bx - ax, bz - az) || 1e-6;
        let pull = ATTRACTION / (d * d);
        if (d < (a.radius + b.radius) * 1.3) {
          const contact = findContact(a, b);
          if (contact.depth > 0) {
            const mesh = joinFilms(a, b, contact);
            if (mesh) {
              this.join(i, j, mesh);
              return;
            }
            // Too messy to fuse cleanly: ease apart and try again.
            if (contact.depth > 4 * a.edge) {
              pull = -200 * contact.depth;
            }
          }
        }
        const share = b.restVolume / (a.restVolume + b.restVolume);
        a.push[0] += ((bx - ax) / d) * pull * share;
        a.push[1] += ((bz - az) / d) * pull * share;
        b.push[0] -= ((bx - ax) / d) * pull * (1 - share);
        b.push[1] -= ((bz - az) / d) * pull * (1 - share);
      }
    }
  }

  private join(i: number, j: number, mesh: NonNullable<ReturnType<typeof joinFilms>>): void {
    const a = this.films[i];
    const b = this.films[j];
    const film = new Film(mesh, [...a.restVolumes, ...b.restVolumes], a.edge);
    const held = a.grab ? a : b.grab ? b : null;
    if (held) {
      film.adoptGrab(held);
    }
    this.films.splice(j, 1);
    this.films[i] = film;
  }
}

/** Middle of a patch of film, seen from above */
function footprint(x: number[]): [number, number] {
  const range = (axis: number) => {
    let [low, high] = [Infinity, -Infinity];
    for (let j = axis; j < x.length; j += 3) {
      [low, high] = [Math.min(low, x[j]), Math.max(high, x[j])];
    }
    return (low + high) / 2;
  };
  return [range(0), range(2)];
}

/** A dome stretched vertically at constant volume, so it wobbles, drifting sideways */
function spawn(radius: number, rings: number, cx: number, cz: number, stretch: number, drift: number): Film {
  const mesh = createDome(radius, rings);
  const side = 1 / Math.sqrt(stretch);
  for (let j = 0; j < mesh.positions.length; j += 3) {
    mesh.positions[j] = mesh.positions[j] * side + cx;
    mesh.positions[j + 1] *= stretch;
    mesh.positions[j + 2] = mesh.positions[j + 2] * side + cz;
  }
  const film = Film.fromMesh(mesh);
  for (let j = 0; j < film.v.length; j += 3) {
    film.v[j] = drift;
  }
  return film;
}
