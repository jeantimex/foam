/*
 * Sends the meshes of films to the GPU.
 */

import type { Vec3 } from '../render/camera';
import type { Burst } from './sim/burst';
import type { Film } from './sim/film';
import { cross, sub } from './view';

/** Numbers per vertex: position, normal, thickness, distance to the edge of a hole, and 1 in small bubbles. */
export const STRIDE = 9;
/** Distance to the hole in a film without one. */
const WHOLE = 1000;

/** What is needed to draw a mesh. */
export interface FilmDraw {
  vertices: GPUBuffer;
  triangles: GPUBuffer;
  edges: GPUBuffer;
  triangleCount: number;
  edgeCount: number;
}

interface FilmBuffers extends FilmDraw {
  /** Film connectivity these buffers were built for. */
  version: number;
  data: Float32Array<ArrayBuffer>;
  seams: Seams;
}

export function upload(
  device: GPUDevice,
  data: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>,
  usage: GPUBufferUsageFlags,
): GPUBuffer {
  const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(buffer, 0, data);
  return buffer;
}

/**
 * Where films meet they share vertices but not normals, so each film gets its own copies there.
 * Copies are numbered after the film's own vertices.
 */
interface Seams {
  /** Vertex each copy stands for */
  source: number[];
  /** First index of every triangle touching a copy */
  touching: number[];
  /** All triangles, with copies in place of shared vertices */
  triangles: Uint32Array<ArrayBuffer>;
}

function splitSeams(film: Film): Seams {
  const { count, labels, topology } = film;
  const triangles = new Uint32Array(film.triangles);
  const source: number[] = [];
  const touching: number[] = [];
  const copies = new Map<string, number>();
  for (let t = 0; t < triangles.length; t += 3) {
    let touches = false;
    for (let k = t; k < t + 3; k++) {
      const i = triangles[k];
      // A plain vertex has rank 0, or 1 where a single film meets the water.
      if (topology.rank[i] === 0 || (topology.rim[i] && topology.rank[i] === 1)) {
        continue;
      }
      const key = `${i} ${labels[(t / 3) * 2]} ${labels[(t / 3) * 2 + 1]}`;
      let copy = copies.get(key);
      if (copy === undefined) {
        copy = count + source.length;
        source.push(i);
        copies.set(key, copy);
      }
      triangles[k] = copy;
      touches = true;
    }
    if (touches) {
      touching.push(t);
    }
  }
  return { source, touching, triangles };
}

export class FilmStore {
  private readonly films = new Map<Film, FilmBuffers>();

  constructor(private readonly device: GPUDevice) {}

  /** Free the buffers of films that are gone or have a new mesh. */
  keep(alive: Film[]): void {
    for (const [film, buffers] of this.films) {
      if (alive.includes(film) && buffers.version === film.version) {
        continue;
      }
      buffers.vertices.destroy();
      buffers.triangles.destroy();
      buffers.edges.destroy();
      this.films.delete(film);
    }
  }

  /** Bring the buffers of a film up to date. */
  sync(film: Film, burst?: Burst): FilmBuffers {
    let b = this.films.get(film);
    if (!b) {
      const seams = splitSeams(film);
      const data = new Float32Array((film.count + seams.source.length) * STRIDE);
      b = {
        version: film.version,
        data,
        seams,
        vertices: this.device.createBuffer({
          size: data.byteLength,
          usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
        }),
        triangles: upload(this.device, seams.triangles, GPUBufferUsage.INDEX),
        edges: upload(this.device, new Uint32Array(film.topology.edges), GPUBufferUsage.INDEX),
        triangleCount: film.triangles.length,
        edgeCount: film.topology.edges.length,
      };
      this.films.set(film, b);
    }
    film.updateNormals();
    const { data, seams } = b;
    for (let i = 0; i < film.count; i++) {
      for (let c = 0; c < 3; c++) {
        data[i * STRIDE + c] = film.x[i * 3 + c];
        data[i * STRIDE + 3 + c] = film.normals[i * 3 + c];
      }
      data[i * STRIDE + 6] = film.thickness[i];
      data[i * STRIDE + 7] = burst ? burst.reach[i] - burst.front : WHOLE;
    }
    seams.source.forEach((i, k) => {
      const at = (film.count + k) * STRIDE;
      data.copyWithin(at, i * STRIDE, (i + 1) * STRIDE);
      data.fill(0, at + 3, at + 6);
    });
    const position = (i: number): Vec3 => [data[i * STRIDE], data[i * STRIDE + 1], data[i * STRIDE + 2]];
    for (const t of seams.touching) {
      const corners = seams.triangles.subarray(t, t + 3);
      const p = position(corners[0]);
      const n = cross(sub(position(corners[1]), p), sub(position(corners[2]), p));
      for (const i of corners) {
        if (i >= film.count) {
          for (let c = 0; c < 3; c++) {
            data[i * STRIDE + 3 + c] += n[c];
          }
        }
      }
    }
    this.device.queue.writeBuffer(b.vertices, 0, b.data);
    return b;
  }
}
