/*
 * The water of the plain views: a mesh that follows the waves, and lines on it.
 */

import { upload } from './filmbuffers';
import { CELL, HALF_WIDTH } from './sim/water';

export type Floor = ReturnType<typeof createFloor>;

export function createFloor(device: GPUDevice) {
  const cells = Math.round((2 * HALF_WIDTH) / CELL);
  // Fine mesh over the simulated square, and four flat slabs out to the horizon
  const at = (i: number) => i * CELL - HALF_WIDTH;
  const n = cells + 1;
  const points: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      points.push(at(c), at(r));
    }
  }
  for (let r = 0; r < cells; r++) {
    for (let c = 0; c < cells; c++) {
      const i = r * n + c;
      indices.push(i, i + n, i + 1, i + 1, i + n, i + n + 1);
    }
  }
  const H = HALF_WIDTH;
  const far = 80;
  for (const [x0, z0, x1, z1] of [
    [-far, -far, far, -H],
    [-far, H, far, far],
    [-far, -H, -H, H],
    [H, -H, far, H],
  ]) {
    const i = points.length / 2;
    points.push(x0, z0, x1, z0, x0, z1, x1, z1);
    indices.push(i, i + 2, i + 1, i + 1, i + 2, i + 3);
  }
  const waterVertices = upload(device, new Float32Array(points), GPUBufferUsage.VERTEX);
  const waterIndices = upload(device, new Uint32Array(indices), GPUBufferUsage.INDEX);

  // Grid lines follow cell edges inside the square so they can bend with the water
  const lines: number[] = [];
  const extent = 30;
  const spacing = 2 * CELL;
  const line = (c: number, from: number, to: number) => lines.push(c, from, c, to, from, c, to, c);
  for (let i = -Math.round(extent / spacing); i <= extent / spacing; i++) {
    const c = i * spacing;
    if (Math.abs(c) > H + 1e-6) {
      line(c, -extent, extent);
      continue;
    }
    line(c, -extent, -H);
    line(c, H, extent);
    for (let k = 0; k < cells; k++) {
      line(c, at(k), at(k + 1));
    }
  }
  const gridVertices = upload(device, new Float32Array(lines), GPUBufferUsage.VERTEX);
  return { waterVertices, waterIndices, waterCount: indices.length, gridVertices, gridCount: lines.length / 2 };
}
