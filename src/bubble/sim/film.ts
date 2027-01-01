/*
 * A soap film as a mesh: surface tension pulls it tight, and the air inside keeps its volume.
 */

import { INNER } from '../place';
import type { MeshData } from './dome';
import { initialThickness } from './flow';
import { compact, needsRemesh, remesh, type EditMesh } from './remesh';
import { BOUNDARY, INTERIOR, Topology } from './topology';

export interface FilmParams {
  /** Film tension (both faces) divided by mass per unit area. Wave speed is its square root. */
  tension: number;
  /** Drag on all motion, 1/s */
  damping: number;
  /** Fraction of neighbour velocity difference removed per substep; kills mesh-scale jitter */
  viscosity: number;
}

export interface Grab {
  vertex: number;
  /** Falloff weight per vertex */
  weights: Float64Array;
  target: [number, number, number];
}

const GRAB_STIFFNESS = 160;
const GRAB_DRAG = 9;
/** Carries the whole bubble along with the pointer */
const GRAB_FOLLOW = 14;
const GRAB_FOLLOW_DRAG = 4;
const GRAB_WIDTH = 0.3;
const RELAX = 0.1;
/** Films keep this close to the middle of the basin along x and z */
const WALL = INNER - 0.03;
/** Floor on a vertex's share of film, relative to the average, so crowded vertices stay stable */
const MIN_VERTEX_AREA = 0.25;
/** How fast flow within the film dies out, 1/s. Shape depends only on normal motion. */
const SURFACE_DRAG = 12;
/** Width of the thick band a burst wall leaves behind */
const SEAM_WIDTH = 0.13;
/** Substeps between mesh quality checks */
const REMESH_INTERVAL = 8;
/** Substeps between searches for badly connected edges */
const FLIP_INTERVAL = 16;

/**
 * One connected piece of soap film enclosing one or more air regions above the
 * water plane y = 0. Regions are numbered from 1; 0 is the open air.
 *
 * Tension pulls each vertex down the gradient of surface area. Air is treated
 * as incompressible: after every step the film is pushed back along the volume
 * gradients, and the size of each push plays the role of that region's pressure.
 * The rim slides freely on the water, so a resting film meets it at 90 degrees.
 * Nothing else shapes the film: the 120 degree junctions and the curve of a
 * shared wall both follow from these two rules.
 */
export class Film {
  /** Target edge length */
  readonly edge: number;
  /** Changes whenever connectivity does */
  version = 0;
  count = 0;
  x!: Float64Array;
  v!: Float64Array;
  normals!: Float64Array;
  /** Film thickness, as a fraction of MAX_THICKNESS */
  thickness!: Float64Array;
  /** State of the swirling flow within the film */
  vorticity!: Float64Array;
  stream!: Float64Array;
  lastVelocity: [number, number, number] = [0, 0, 0];
  triangles!: Uint32Array;
  /** Per triangle: region behind it, region its normal points into */
  labels!: Uint8Array;
  topology!: Topology;
  /** Vertex pairs along the water, including the feet of shared walls */
  waterline!: Uint32Array;
  waterlineIsWall!: Uint8Array;
  readonly restVolumes: number[];
  volumes: number[] = [];
  area = 0;
  /** Horizontal acceleration applied to the whole bubble */
  readonly push: [number, number] = [0, 0];
  grab: Grab | null = null;

  private prev!: Float64Array;
  private gradA!: Float64Array;
  /** Volume gradients, one block per region */
  private gradV!: Float64Array;
  private vertexArea!: Float64Array;
  private sum!: Float64Array;
  private weight!: Float64Array;
  /** Per edge: bit 0 if b influences a, bit 1 if a influences b */
  private reach!: Uint8Array;
  private degree!: Float64Array;
  private steps = 0;

  constructor(mesh: EditMesh, restVolumes: number[], edge: number) {
    this.edge = edge;
    this.restVolumes = restVolumes;
    this.setMesh(mesh);
  }

  /** A single bubble holding whatever air the mesh encloses */
  static fromMesh(mesh: MeshData): Film {
    const n = mesh.triangles.length / 3;
    const labels: number[] = [];
    for (let t = 0; t < n; t++) {
      labels.push(1, 0);
    }
    const x = Array.from(mesh.positions);
    const zero = x.map(() => 0);
    const film = new Film({ x, v: zero, liquid: zero, triangles: Array.from(mesh.triangles), labels }, [0], 1);
    const [cx, cz] = film.center();
    let top = 0;
    for (let j = 1; j < x.length; j += 3) {
      top = Math.max(top, x[j]);
    }
    for (let i = 0; i < film.count; i++) {
      film.thickness[i] = initialThickness(x[i * 3] - cx, x[i * 3 + 1], x[i * 3 + 2] - cz, top);
    }
    // Edge of an equilateral triangle with the average area
    const edge = Math.sqrt((film.area / n) * (4 / Math.sqrt(3)));
    return new Film(film.toEdit(), [film.volumes[0]], edge);
  }

  get regions(): number {
    return this.restVolumes.length;
  }

  get restVolume(): number {
    return this.restVolumes.reduce((a, b) => a + b, 0);
  }

  get volume(): number {
    return this.volumes.reduce((a, b) => a + b, 0);
  }

  /** Radius of the hemisphere holding all of this film's air */
  get radius(): number {
    return Math.cbrt((3 * this.restVolume) / (2 * Math.PI));
  }

  /** Centre of the footprint on the water */
  center(): [number, number] {
    const { x, topology } = this;
    let cx = 0;
    let cz = 0;
    let total = 0;
    for (let e = 0; e < topology.kind.length; e++) {
      if (topology.kind[e] !== BOUNDARY) {
        continue;
      }
      const a = topology.edges[e * 2] * 3;
      const b = topology.edges[e * 2 + 1] * 3;
      const l = Math.hypot(x[a] - x[b], x[a + 2] - x[b + 2]);
      cx += (l * (x[a] + x[b])) / 2;
      cz += (l * (x[a + 2] + x[b + 2])) / 2;
      total += l;
    }
    return [cx / total, cz / total];
  }

  /** Smallest and largest x and z */
  extent(): [[number, number], [number, number]] {
    const { x } = this;
    const low: [number, number] = [Infinity, Infinity];
    const high: [number, number] = [-Infinity, -Infinity];
    for (let j = 0; j < x.length; j += 3) {
      low[0] = Math.min(low[0], x[j]);
      high[0] = Math.max(high[0], x[j]);
      low[1] = Math.min(low[1], x[j + 2]);
      high[1] = Math.max(high[1], x[j + 2]);
    }
    return [low, high];
  }

  toEdit(): EditMesh {
    const liquid: number[] = [];
    for (let i = 0; i < this.count; i++) {
      liquid.push(this.thickness[i], this.vorticity[i], this.stream[i]);
    }
    return {
      liquid,
      x: Array.from(this.x),
      v: Array.from(this.v),
      triangles: Array.from(this.triangles),
      labels: Array.from(this.labels),
    };
  }

  /** Burst every wall between regions, pooling their air */
  breakWalls(): void {
    if (this.regions === 1) {
      return;
    }
    this.sweepWallsIntoSeam();
    const mesh = this.toEdit();
    for (let t = 0; t < mesh.labels.length; t += 2) {
      if (mesh.labels[t + 1] !== 0) {
        mesh.labels[t] = 255;
      } else {
        mesh.labels[t] = 1;
      }
    }
    compact(mesh);
    this.restVolumes.splice(0, this.regions, this.restVolume);
    this.setMesh(mesh);
  }

  /**
   * Take away the film between a region and the open air, and return it. The air is lost. Walls to other
   * regions become their outer film. With a single region nothing remains, and this film must not be used again.
   */
  releaseRegion(region: number): EditMesh {
    const patch = this.toEdit();
    const rest = this.toEdit();
    for (let t = 0; t < patch.labels.length; t += 2) {
      const [behind, front] = [patch.labels[t], patch.labels[t + 1]];
      if (behind === region && front === 0) {
        rest.labels[t] = 255;
        patch.labels[t] = 1;
        continue;
      }
      patch.labels[t] = 255;
      if (behind === region) {
        // Turn it over: what was in front is now the inside.
        const k = (t / 2) * 3;
        [rest.triangles[k + 1], rest.triangles[k + 2]] = [rest.triangles[k + 2], rest.triangles[k + 1]];
        rest.labels[t] = front;
        rest.labels[t + 1] = 0;
      } else if (front === region) {
        rest.labels[t + 1] = 0;
      }
      for (const side of [t, t + 1]) {
        if (rest.labels[side] > region) {
          rest.labels[side]--;
        }
      }
    }
    compact(patch);
    if (this.regions > 1) {
      this.restVolumes.splice(region - 1, 1);
      compact(rest);
      this.setMesh(rest);
    }
    return patch;
  }

  /** A bursting wall pulls back to its edge, leaving its liquid in a band along the seam */
  private sweepWallsIntoSeam(): void {
    const { x, topology, triangles, labels, thickness, count } = this;
    const seam: number[] = [];
    for (let i = 0; i < count; i++) {
      if (topology.rank[i] > 0 && !topology.rim[i]) {
        seam.push(i * 3);
      }
    }
    const share = new Float64Array(count);
    let liquid = 0;
    for (let t = 0; t < triangles.length; t += 3) {
      const ids = [triangles[t], triangles[t + 1], triangles[t + 2]];
      const [a, b, c] = ids.map((i) => i * 3);
      const ux = x[b] - x[a],
        uy = x[b + 1] - x[a + 1],
        uz = x[b + 2] - x[a + 2];
      const wx = x[c] - x[a],
        wy = x[c + 1] - x[a + 1],
        wz = x[c + 2] - x[a + 2];
      const third = Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 6;
      for (const i of ids) {
        if (labels[(t / 3) * 2 + 1] !== 0) {
          liquid += third * thickness[i];
        } else {
          share[i] += third;
        }
      }
    }
    const near = new Float64Array(count);
    let total = 0;
    for (let i = 0; i < count; i++) {
      if (share[i] === 0) {
        continue;
      }
      let d2 = Infinity;
      for (const s of seam) {
        d2 = Math.min(d2, (x[i * 3] - x[s]) ** 2 + (x[i * 3 + 1] - x[s + 1]) ** 2 + (x[i * 3 + 2] - x[s + 2]) ** 2);
      }
      near[i] = Math.exp(-d2 / (2 * SEAM_WIDTH ** 2));
      total += near[i] * share[i];
    }
    for (let i = 0; i < count; i++) {
      thickness[i] = Math.min(1, thickness[i] + (near[i] * liquid) / (total || 1));
    }
  }

  /** Scale mesh maintenance by the number of world ticks per film update, even when tension splits the update. */
  step(dt: number, params: FilmParams, interval: number): void {
    this.maintainMesh(interval);
    const { x, v, prev, gradA, vertexArea, count } = this;
    const { rim } = this.topology;
    this.measure();

    for (let i = 0; i < count; i++) {
      const k = (-params.tension / vertexArea[i]) * dt;
      const j = i * 3;
      v[j] += gradA[j] * k + this.push[0] * dt;
      v[j + 1] += gradA[j + 1] * k;
      v[j + 2] += gradA[j + 2] * k + this.push[1] * dt;
    }
    if (this.grab) {
      this.applyGrab(this.grab, dt, params.tension);
    }

    prev.set(x);
    for (let i = 0; i < count; i++) {
      const j = i * 3;
      if (rim[i]) {
        v[j + 1] = 0;
      }
      x[j] += v[j] * dt;
      x[j + 1] += v[j + 1] * dt;
      x[j + 2] += v[j + 2] * dt;
    }
    this.restoreVolumes();
    // Steel stops the film. Air squeezed out here comes back with the next step.
    for (let j = 0; j < x.length; j += 3) {
      x[j] = Math.min(WALL, Math.max(-WALL, x[j]));
      x[j + 2] = Math.min(WALL, Math.max(-WALL, x[j + 2]));
    }
    for (let j = 0; j < x.length; j++) {
      v[j] = (x[j] - prev[j]) / dt;
    }

    this.dampVelocity(dt, params);
    this.relaxMesh(RELAX * interval);
  }

  /** Grab the film around a vertex; falloff is a Gaussian relative to bubble size. */
  startGrab(vertex: number): void {
    this.grab = {
      vertex,
      weights: this.falloff(vertex, GRAB_WIDTH),
      target: [this.x[vertex * 3], this.x[vertex * 3 + 1], this.x[vertex * 3 + 2]],
    };
  }

  /** Take over a grab from a film that has been absorbed into this one */
  adoptGrab(from: Film): void {
    const { vertex, target } = from.grab!;
    this.startGrab(this.nearest(Array.from(from.x.subarray(vertex * 3, vertex * 3 + 3))));
    this.grab!.target = target;
  }

  /** Push the film inward around a vertex */
  poke(vertex: number, speed: number): void {
    this.updateNormals();
    const w = this.falloff(vertex, 0.25);
    const n = vertex * 3;
    for (let i = 0; i < this.count; i++) {
      for (let c = 0; c < 3; c++) {
        this.v[i * 3 + c] -= this.normals[n + c] * speed * w[i];
      }
    }
  }

  /** Unit normals for display. At a junction only the outer films count. */
  updateNormals(): void {
    const { x, normals, triangles, labels, topology } = this;
    normals.fill(0);
    for (let t = 0; t < triangles.length; t += 3) {
      const wall = labels[(t / 3) * 2 + 1] !== 0;
      const a = triangles[t] * 3,
        b = triangles[t + 1] * 3,
        c = triangles[t + 2] * 3;
      const ux = x[b] - x[a],
        uy = x[b + 1] - x[a + 1],
        uz = x[b + 2] - x[a + 2];
      const wx = x[c] - x[a],
        wy = x[c + 1] - x[a + 1],
        wz = x[c + 2] - x[a + 2];
      const nx = uy * wz - uz * wy,
        ny = uz * wx - ux * wz,
        nz = ux * wy - uy * wx;
      for (const j of [a, b, c]) {
        const i = j / 3;
        if (wall && topology.rank[i] > 0 && !(topology.rim[i] && topology.rank[i] === 1)) {
          continue;
        }
        normals[j] += nx;
        normals[j + 1] += ny;
        normals[j + 2] += nz;
      }
    }
    for (let j = 0; j < normals.length; j += 3) {
      const l = Math.hypot(normals[j], normals[j + 1], normals[j + 2]) || 1;
      normals[j] /= l;
      normals[j + 1] /= l;
      normals[j + 2] /= l;
    }
  }

  meanVelocity(): [number, number, number] {
    const m: [number, number, number] = [0, 0, 0];
    for (let j = 0; j < this.v.length; j++) {
      m[j % 3] += this.v[j];
    }
    return [m[0] / this.count, m[1] / this.count, m[2] / this.count];
  }

  private setMesh(mesh: EditMesh, topology?: Topology): void {
    const held = this.grab ? Array.from(this.x.subarray(this.grab.vertex * 3, this.grab.vertex * 3 + 3)) : null;
    this.x = Float64Array.from(mesh.x);
    this.v = Float64Array.from(mesh.v);
    const channel = (c: number) => Float64Array.from({ length: mesh.x.length / 3 }, (_, i) => mesh.liquid[i * 3 + c]);
    this.thickness = channel(0);
    this.vorticity = channel(1);
    this.stream = channel(2);
    this.triangles = topology?.triangles ?? Uint32Array.from(mesh.triangles);
    this.labels = Uint8Array.from(mesh.labels);
    this.count = mesh.x.length / 3;
    const topo = (this.topology = topology ?? new Topology(this.count, this.triangles));
    const n3 = this.count * 3;
    this.normals = new Float64Array(n3);
    this.prev = new Float64Array(n3);
    this.gradA = new Float64Array(n3);
    this.gradV = new Float64Array(n3 * this.regions);
    this.sum = new Float64Array(n3);
    this.vertexArea = new Float64Array(this.count);
    this.weight = new Float64Array(this.count);
    this.degree = new Float64Array(this.count);
    this.reach = new Uint8Array(topo.kind.length);
    for (let e = 0; e < topo.kind.length; e++) {
      const a = topo.edges[e * 2];
      const b = topo.edges[e * 2 + 1];
      // Curve vertices only average along their curve, so they never leave it.
      const curve = topo.kind[e] !== INTERIOR;
      const toA = topo.rank[a] === 0 || (curve && topo.rank[a] === 1);
      const toB = topo.rank[b] === 0 || (curve && topo.rank[b] === 1);
      this.reach[e] = (toA ? 1 : 0) | (toB ? 2 : 0);
      if (toA) {
        this.degree[a]++;
      }
      if (toB) {
        this.degree[b]++;
      }
    }
    for (let i = 0; i < this.count; i++) {
      if (topo.rim[i]) {
        this.x[i * 3 + 1] = this.v[i * 3 + 1] = 0;
      }
    }
    const line: number[] = [];
    const isWall: number[] = [];
    for (let e = 0; e < topo.kind.length; e++) {
      if (topo.kind[e] !== BOUNDARY) {
        continue;
      }
      const a = topo.edges[e * 2];
      const b = topo.edges[e * 2 + 1];
      line.push(a, b);
      isWall.push(this.labels[topo.sharing(a, b)[0] * 2 + 1] ? 1 : 0);
    }
    this.waterline = Uint32Array.from(line);
    this.waterlineIsWall = Uint8Array.from(isWall);
    if (this.grab && held) {
      this.grab.vertex = this.nearest(held);
      this.grab.weights = this.falloff(this.grab.vertex, GRAB_WIDTH);
    }
    this.version++;
    this.measure();
  }

  private maintainMesh(interval: number): void {
    const step = this.steps;
    this.steps += interval;
    if (step % REMESH_INTERVAL !== 0) {
      return;
    }
    const checkFlips = step % FLIP_INTERVAL === 0;
    if (!needsRemesh(this.x, this.topology, this.edge, checkFlips)) {
      return;
    }
    const mesh = this.toEdit();
    this.setMesh(mesh, remesh(mesh, this.edge, this.topology));
    // Editing shaves off a sliver of air; put it back without adding velocity.
    this.restoreVolumes();
  }

  private nearest(p: number[]): number {
    const { x } = this;
    let nearest = 0;
    let best = Infinity;
    for (let i = 0; i < this.count; i++) {
      const d = Math.hypot(x[i * 3] - p[0], x[i * 3 + 1] - p[1], x[i * 3 + 2] - p[2]);
      if (d < best) {
        [best, nearest] = [d, i];
      }
    }
    return nearest;
  }

  private falloff(vertex: number, width: number): Float64Array {
    const w = new Float64Array(this.count);
    const s = 2 * (width * this.radius) ** 2;
    const { x } = this;
    const g = vertex * 3;
    for (let i = 0; i < this.count; i++) {
      const j = i * 3;
      const d2 = (x[j] - x[g]) ** 2 + (x[j + 1] - x[g + 1]) ** 2 + (x[j + 2] - x[g + 2]) ** 2;
      w[i] = Math.exp(-d2 / s);
    }
    return w;
  }

  private applyGrab(grab: Grab, dt: number, tension: number): void {
    const { x, v, count } = this;
    const g = grab.vertex * 3;
    const d = [0, 1, 2].map((c) => grab.target[c] - x[g + c]);
    // A film can only resist so much force before it is drawn into an endless
    // tube, so the local pull is capped by what tension can hold.
    const pull = d.map((e, c) => e * GRAB_STIFFNESS - v[g + c] * GRAB_DRAG);
    const limit = (1.8 * tension) / this.radius;
    const scale = Math.min(1, limit / (Math.hypot(pull[0], pull[1], pull[2]) || 1));
    const reach = Math.min(1, (2 * this.radius) / (Math.hypot(d[0], d[2]) || 1));
    const mean = this.meanVelocity();
    for (let c = 0; c < 3; c++) {
      const local = pull[c] * scale * dt;
      const whole = c === 1 ? 0 : (d[c] * reach * GRAB_FOLLOW - mean[c] * GRAB_FOLLOW_DRAG) * dt;
      for (let i = 0; i < count; i++) {
        v[i * 3 + c] += local * grab.weights[i] + whole;
      }
    }
  }

  /** Area, volumes and their gradients with respect to every vertex */
  private measure(): void {
    const { x, triangles, labels, gradA, gradV, vertexArea, normals, regions } = this;
    const { rank, rim, along } = this.topology;
    const n3 = this.count * 3;
    gradA.fill(0);
    gradV.fill(0);
    vertexArea.fill(0);
    normals.fill(0);
    const volumes = Array.from({ length: regions }, () => 0);
    let area = 0;
    for (let t = 0, l = 0; t < triangles.length; t += 3, l += 2) {
      const a = triangles[t] * 3;
      const b = triangles[t + 1] * 3;
      const c = triangles[t + 2] * 3;
      const ax = x[a],
        ay = x[a + 1],
        az = x[a + 2];
      const bx = x[b],
        by = x[b + 1],
        bz = x[b + 2];
      const cx = x[c],
        cy = x[c + 1],
        cz = x[c + 2];

      const ux = bx - ax,
        uy = by - ay,
        uz = bz - az;
      const wx = cx - ax,
        wy = cy - ay,
        wz = cz - az;
      let nx = uy * wz - uz * wy;
      let ny = uz * wx - ux * wz;
      let nz = ux * wy - uy * wx;
      const len = Math.sqrt(nx * nx + ny * ny + nz * nz) + 1e-30;
      nx /= len;
      ny /= len;
      nz /= len;
      area += len / 2;
      const third = len / 6;
      vertexArea[triangles[t]] += third;
      vertexArea[triangles[t + 1]] += third;
      vertexArea[triangles[t + 2]] += third;

      // dA/da = n x (c - b) / 2, and cyclic. The three sum to zero.
      const ex = cx - bx,
        ey = cy - by,
        ez = cz - bz;
      const gax = (ny * ez - nz * ey) / 2;
      const gay = (nz * ex - nx * ez) / 2;
      const gaz = (nx * ey - ny * ex) / 2;
      const gbx = (nz * wy - ny * wz) / 2;
      const gby = (nx * wz - nz * wx) / 2;
      const gbz = (ny * wx - nx * wy) / 2;
      gradA[a] += gax;
      gradA[a + 1] += gay;
      gradA[a + 2] += gaz;
      gradA[b] += gbx;
      gradA[b + 1] += gby;
      gradA[b + 2] += gbz;
      gradA[c] -= gax + gbx;
      gradA[c + 1] -= gay + gby;
      gradA[c + 2] -= gaz + gbz;

      // Tetrahedron to the origin. The origin lies in the water plane, so the
      // open base of each region contributes nothing.
      const pax = (by * cz - bz * cy) / 6,
        pay = (bz * cx - bx * cz) / 6,
        paz = (bx * cy - by * cx) / 6;
      const pbx = (cy * az - cz * ay) / 6,
        pby = (cz * ax - cx * az) / 6,
        pbz = (cx * ay - cy * ax) / 6;
      const pcx = (ay * bz - az * by) / 6,
        pcy = (az * bx - ax * bz) / 6,
        pcz = (ax * by - ay * bx) / 6;
      const volume = ax * pax + ay * pay + az * paz;
      for (let side = 0; side < 2; side++) {
        const region = labels[l + side];
        if (region === 0) {
          continue;
        }
        const s = side === 0 ? 1 : -1;
        const o = (region - 1) * n3;
        volumes[region - 1] += s * volume;
        gradV[o + a] += s * pax;
        gradV[o + a + 1] += s * pay;
        gradV[o + a + 2] += s * paz;
        gradV[o + b] += s * pbx;
        gradV[o + b + 1] += s * pby;
        gradV[o + b + 2] += s * pbz;
        gradV[o + c] += s * pcx;
        gradV[o + c + 1] += s * pcy;
        gradV[o + c + 2] += s * pcz;
      }
      normals[a] += pax;
      normals[a + 1] += pay;
      normals[a + 2] += paz;
      normals[b] += pbx;
      normals[b + 1] += pby;
      normals[b + 2] += pbz;
      normals[c] += pcx;
      normals[c + 1] += pcy;
      normals[c + 2] += pcz;
    }

    const minArea = (MIN_VERTEX_AREA * area) / this.count;
    for (let i = 0; i < this.count; i++) {
      const j = i * 3;
      if (vertexArea[i] < minArea) {
        vertexArea[i] = minArea;
      }
      if (rim[i]) {
        gradA[j + 1] = normals[j + 1] = 0;
        for (let o = 0; o < regions; o++) {
          gradV[o * n3 + j + 1] = 0;
        }
      }
      // Tension in a uniform film acts only across it. The discrete gradient
      // has a small in-surface part too, which bunches vertices together and
      // feeds on itself, so remove the directions in which a vertex can slide
      // without changing the shape.
      if (rank[i] === 0 || (rank[i] === 1 && rim[i])) {
        const nx = normals[j],
          ny = normals[j + 1],
          nz = normals[j + 2];
        const k = (gradA[j] * nx + gradA[j + 1] * ny + gradA[j + 2] * nz) / (nx * nx + ny * ny + nz * nz + 1e-30);
        gradA[j] = nx * k;
        gradA[j + 1] = ny * k;
        gradA[j + 2] = nz * k;
      } else if (rank[i] === 1) {
        this.stripAlong(gradA, i, along, 1);
      }
    }
    this.area = area;
    this.volumes = volumes;
  }

  /** Remove a fraction of a field's component along the curve through vertex i */
  private stripAlong(field: Float64Array, i: number, along: Int32Array, fraction: number): void {
    const { x } = this;
    const j = i * 3;
    const p = along[i * 2] * 3;
    const q = along[i * 2 + 1] * 3;
    const tx = x[q] - x[p],
      ty = x[q + 1] - x[p + 1],
      tz = x[q + 2] - x[p + 2];
    const k =
      (fraction * (field[j] * tx + field[j + 1] * ty + field[j + 2] * tz)) / (tx * tx + ty * ty + tz * tz + 1e-30);
    field[j] -= tx * k;
    field[j + 1] -= ty * k;
    field[j + 2] -= tz * k;
  }

  private measureVolumes(): number[] {
    const { x, triangles, labels } = this;
    const volumes = Array.from({ length: this.regions }, () => 0);
    for (let t = 0, l = 0; t < triangles.length; t += 3, l += 2) {
      const a = triangles[t] * 3;
      const b = triangles[t + 1] * 3;
      const c = triangles[t + 2] * 3;
      const volume =
        (x[a] * (x[b + 1] * x[c + 2] - x[b + 2] * x[c + 1]) +
          x[a + 1] * (x[b + 2] * x[c] - x[b] * x[c + 2]) +
          x[a + 2] * (x[b] * x[c + 1] - x[b + 1] * x[c])) /
        6;
      if (labels[l]) {
        volumes[labels[l] - 1] += volume;
      }
      if (labels[l + 1]) {
        volumes[labels[l + 1] - 1] -= volume;
      }
    }
    return volumes;
  }

  /** Move the film along the volume gradients until every region holds its own air again */
  private restoreVolumes(): void {
    const { x, gradV, vertexArea, regions, count } = this;
    const { rim } = this.topology;
    const n3 = count * 3;
    const matrix: number[][] = [];
    const volumes = this.measureVolumes();
    for (let r = 0; r < regions; r++) {
      const row: number[] = [];
      for (let s = 0; s < regions; s++) {
        let m = 0;
        for (let i = 0; i < count; i++) {
          const p = r * n3 + i * 3;
          const q = s * n3 + i * 3;
          m += (gradV[p] * gradV[q] + gradV[p + 1] * gradV[q + 1] + gradV[p + 2] * gradV[q + 2]) / vertexArea[i];
        }
        row.push(m);
      }
      row.push(this.restVolumes[r] - volumes[r]);
      matrix.push(row);
    }
    const lambda = solve(matrix);
    for (let i = 0; i < count; i++) {
      const j = i * 3;
      for (let r = 0; r < regions; r++) {
        const k = lambda[r] / vertexArea[i];
        const o = r * n3 + j;
        x[j] += gradV[o] * k;
        x[j + 1] += gradV[o + 1] * k;
        x[j + 2] += gradV[o + 2] * k;
      }
      if (!rim[i] && x[j + 1] < 1e-4) {
        x[j + 1] = 1e-4;
      }
    }
  }

  private dampVelocity(dt: number, params: FilmParams): void {
    const { v, sum, degree, reach, normals } = this;
    const { edges, rank, rim, along } = this.topology;
    sum.fill(0);
    if (params.viscosity > 0) {
      for (let e = 0; e < reach.length; e++) {
        const a = edges[e * 2] * 3;
        const b = edges[e * 2 + 1] * 3;
        for (let c = 0; c < 3; c++) {
          const d = v[b + c] - v[a + c];
          if (reach[e] & 1) {
            sum[a + c] += d;
          }
          if (reach[e] & 2) {
            sum[b + c] -= d;
          }
        }
      }
    }
    const keep = Math.exp(-params.damping * dt);
    for (let i = 0; i < this.count; i++) {
      const k = params.viscosity / (degree[i] || 1);
      for (let j = i * 3; j < i * 3 + 3; j++) {
        v[j] = (v[j] + sum[j] * k) * keep;
      }
    }

    const [mx, , mz] = this.meanVelocity();
    const slip = 1 - Math.exp(-SURFACE_DRAG * dt);
    for (let i = 0; i < this.count; i++) {
      const j = i * 3;
      if (rank[i] === 2) {
        continue;
      }
      v[j] -= mx;
      v[j + 2] -= mz;
      if (rank[i] === 1 && !rim[i]) {
        this.stripAlong(v, i, along, slip);
      } else {
        const nx = normals[j],
          ny = normals[j + 1],
          nz = normals[j + 2];
        const k = (v[j] * nx + v[j + 1] * ny + v[j + 2] * nz) / (nx * nx + ny * ny + nz * nz + 1e-30);
        v[j] -= (v[j] - nx * k) * slip;
        v[j + 1] -= (v[j + 1] - ny * k) * slip;
        v[j + 2] -= (v[j + 2] - nz * k) * slip;
      }
      v[j] += mx;
      v[j + 2] += mz;
    }
  }

  /**
   * Slide vertices within the surface to keep triangles even. Tension does not
   * care where vertices sit inside the film, so nothing else stops them bunching.
   * Neighbours are weighted by area: with equal weights the mesh can slide into
   * one spot at no cost, because that smoothing ignores conformal scaling.
   */
  private relaxMesh(strength: number): void {
    const { x, sum, normals, reach, vertexArea, weight } = this;
    const { edges, kind, rank, rim, along } = this.topology;
    sum.fill(0);
    weight.fill(0);
    for (let e = 0; e < reach.length; e++) {
      const a = edges[e * 2];
      const b = edges[e * 2 + 1];
      const curve = kind[e] !== INTERIOR;
      // Rim vertices own only half a neighbourhood.
      const wa = curve ? 1 : vertexArea[a] * (1 + rim[a]);
      const wb = curve ? 1 : vertexArea[b] * (1 + rim[b]);
      if (reach[e] & 1) {
        weight[a] += wb;
      }
      if (reach[e] & 2) {
        weight[b] += wa;
      }
      for (let c = 0; c < 3; c++) {
        const d = x[b * 3 + c] - x[a * 3 + c];
        if (reach[e] & 1) {
          sum[a * 3 + c] += d * wb;
        }
        if (reach[e] & 2) {
          sum[b * 3 + c] -= d * wa;
        }
      }
    }
    for (let i = 0; i < this.count; i++) {
      if (weight[i] === 0) {
        continue;
      }
      const j = i * 3;
      let dx = sum[j],
        dy = sum[j + 1],
        dz = sum[j + 2];
      if (rank[i] === 1 && !rim[i]) {
        const p = along[i * 2] * 3;
        const q = along[i * 2 + 1] * 3;
        const tx = x[q] - x[p],
          ty = x[q + 1] - x[p + 1],
          tz = x[q + 2] - x[p + 2];
        const k = (dx * tx + dy * ty + dz * tz) / (tx * tx + ty * ty + tz * tz + 1e-30);
        dx = tx * k;
        dy = ty * k;
        dz = tz * k;
      } else {
        const nx = normals[j],
          ny = normals[j + 1],
          nz = normals[j + 2];
        const k = (dx * nx + dy * ny + dz * nz) / (nx * nx + ny * ny + nz * nz + 1e-30);
        dx -= nx * k;
        dy -= ny * k;
        dz -= nz * k;
      }
      const k = strength / weight[i];
      x[j] += dx * k;
      x[j + 1] += dy * k;
      x[j + 2] += dz * k;
    }
  }
}

/** Gaussian elimination on a small augmented, symmetric positive system */
function solve(m: number[][]): number[] {
  const n = m.length;
  for (let i = 0; i < n; i++) {
    const pivot = m[i][i] || 1e-30;
    for (let r = i + 1; r < n; r++) {
      const f = m[r][i] / pivot;
      for (let c = i; c <= n; c++) {
        m[r][c] -= f * m[i][c];
      }
    }
  }
  const out = Array.from({ length: n }, () => 0);
  for (let i = n - 1; i >= 0; i--) {
    let s = m[i][n];
    for (let c = i + 1; c < n; c++) {
      s -= m[i][c] * out[c];
    }
    out[i] = s / (m[i][i] || 1e-30);
  }
  return out;
}
