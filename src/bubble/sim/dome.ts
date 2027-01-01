/*
 * The mesh of a bubble when it is made.
 */

export interface MeshData {
  /** xyz per vertex */
  positions: Float64Array;
  /** Outward-facing (counter-clockwise) triangles */
  triangles: Uint32Array;
}

/**
 * Open hemisphere resting on y = 0, built from hexagonal rings so that the
 * triangles are close to equilateral everywhere (no pinched pole).
 */
export function createDome(radius: number, rings: number, cx = 0, cz = 0): MeshData {
  const count = 1 + 3 * rings * (rings + 1);
  const positions = new Float64Array(count * 3);
  const triangles = new Uint32Array(6 * rings * rings * 3);

  const index = (ring: number, j: number) => (ring === 0 ? 0 : 1 + 3 * ring * (ring - 1) + (j % (6 * ring)));

  positions.set([cx, radius, cz], 0);
  for (let k = 1; k <= rings; k++) {
    const theta = ((k / rings) * Math.PI) / 2;
    for (let j = 0; j < 6 * k; j++) {
      const phi = (j / (6 * k)) * Math.PI * 2;
      const i = index(k, j);
      positions[i * 3] = cx + radius * Math.sin(theta) * Math.cos(phi);
      positions[i * 3 + 1] = k === rings ? 0 : radius * Math.cos(theta);
      positions[i * 3 + 2] = cz + radius * Math.sin(theta) * Math.sin(phi);
    }
  }

  let t = 0;
  for (let k = 1; k <= rings; k++) {
    for (let s = 0; s < 6; s++) {
      for (let j = 0; j < k; j++) {
        const outer = s * k + j;
        const inner = s * (k - 1) + j;
        triangles[t++] = index(k, outer);
        triangles[t++] = index(k - 1, inner);
        triangles[t++] = index(k, outer + 1);
        if (j < k - 1) {
          triangles[t++] = index(k - 1, inner);
          triangles[t++] = index(k - 1, inner + 1);
          triangles[t++] = index(k, outer + 1);
        }
      }
    }
  }
  return { positions, triangles };
}
