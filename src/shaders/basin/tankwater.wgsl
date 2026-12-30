/*
 * Where rays cross the surface of the water in the tank, and how water bends and mirrors them.
 */

/// Smoothed water density, 0 air to 1 water, one texel per voxel.
@group(1) @binding(3) var surfaceTexture: texture_3d<f32>;
/// Highest (red) and lowest (green) density per block of 8³ voxels (occupancy.wgsl).
@group(1) @binding(4) var occupancyTexture: texture_3d<f32>;
@group(1) @binding(8) var linearSampler: sampler;

/// The density at which the surface is drawn.
const WATER_EDGE = 0.36;
/// How much slower light is in water than in air.
const WATER_INDEX = 1.333;

/// Density of the water at a point of the scene.
fn water_density(p: vec3f) -> f32 {
  let size = vec3f(params.surfaceSize) * params.voxel;
  return textureSampleLevel(surfaceTexture, linearSampler, (p - TANK_ORIGIN) / size, 0.0).r;
}

// Near a drop's contact line, a single trilinear sample exposes the voxel
// corners. Average four staggered samples with a common centre of mass.
fn edge_density(p: vec3f, d: f32) -> f32 {
  if (d <= 0.0) {
    return water_density(p);
  }
  return
    0.25 * (water_density(p + vec3f(d, d, d))
      + water_density(p + vec3f(d, -d, -d))
      + water_density(p + vec3f(-d, d, -d))
      + water_density(p + vec3f(-d, -d, d)));
}

/// Follow a ray to the next surface of the water, and return the distance or `farthest`. From inside the water, that
/// is the way out. A ray that starts on the surface leaves out the first `skipped` metres.
fn hit_water(origin: vec3f, direction: vec3f, farthest: f32, inside: bool, skipped: f32) -> f32 {
  let start = origin - TANK_ORIGIN;
  let inverse = inverse_of(direction);
  let range = box_range(start, inverse, vec3f(params.dx), (vec3f(params.gridSize) - 1.0) * params.dx);
  var t = max(range.x, skipped) + 1e-4;
  let end = min(range.y, farthest);
  let blockSize = 8.0 * params.voxel;
  var before = t;
  let side = select(1.0, -1.0, inside);
  let radius = select(0.32 * params.voxel * (1.0 - smoothstep(1.1, 1.6, farthest)), 0.0, inside);

  for (var i = 0; i < 220 && t < end; i++) {
    // Skip a whole block if the surface cannot be in it: jump to where the ray leaves it.
    let block = floor((start + direction * t) / blockSize);
    let extremes = textureLoad(occupancyTexture, vec3i(block), 0).rg;
    if ((!inside && extremes.r < WATER_EDGE) || (inside && extremes.g > WATER_EDGE)) {
      let exits = max((block * blockSize - start) * inverse, ((block + 1.0) * blockSize - start) * inverse);
      before = t;
      t = max(min(exits.x, min(exits.y, exits.z)), t) + 1e-4;
      continue;
    }

    let d = radius * (1.0 - smoothstep(3.0, 5.0, (farthest - t) / params.voxel));
    let value = side * (edge_density(origin + direction * t, d) - WATER_EDGE);
    if (value > 0.0) {
      // Crossed. Halve the interval a few times.
      var low = before;
      var high = t;
      for (var n = 0; n < 6; n++) {
        let middle = 0.5 * (low + high);
        if (side * (edge_density(origin + direction * middle, d) - WATER_EDGE) > 0.0) {
          high = middle;
        } else {
          low = middle;
        }
      }
      return min(0.5 * (low + high), farthest);
    }
    before = t;
    // Smaller steps where the surface is near.
    let next = t + params.voxel * clamp(-1.6 * value / WATER_EDGE, select(0.35, 0.15, d > 0.0), 0.9);
    // Always sample the last sliver against the solid, even between march steps.
    t = select(next, end - 1e-5, d > 0.0 && next >= end && t < end - 1e-5);
  }
  return farthest;
}

/// The same along with the steel or the floor behind it. Particles keep a little distance from walls, and the surface can end just
/// before one. That is not air: water touches the steel there.
fn hit_water_before(origin: vec3f, direction: vec3f, hit: Hit, farthest: f32, inside: bool, skipped: f32) -> f32 {
  let distance = hit_water(origin, direction, farthest, inside, skipped);
  if (!inside || farthest >= FAR) {
    return distance;
  }
  let steepness = select(direction.z, dot(faces[hit.face].normal, direction), hit.distance == farthest);
  let gap = 2.0 * params.voxel / max(abs(steepness), 0.15);
  return select(distance, farthest, farthest - distance < gap);
}

/// The normal of the surface, pointing into the air.
fn water_normal(p: vec3f) -> vec3f {
  let e = vec2f(params.voxel, 0);
  return
    normalize(
      vec3f(
        water_density(p - e.xyy) - water_density(p + e.xyy),
        water_density(p - e.yxy) - water_density(p + e.yxy),
        water_density(p - e.yyx) - water_density(p + e.yyx),
      ) + vec3f(0, 0, 1e-6),
    );
}

/// Share of light that a smooth surface mirrors (Fresnel). `ratio` is the index of the far side over that of the near
/// one. Returns 1 when nothing gets through.
fn mirrored(cosine: f32, ratio: f32) -> f32 {
  let g2 = ratio * ratio - 1.0 + cosine * cosine;
  if (g2 <= 0.0) {
    return 1.0;
  }
  let g = sqrt(g2);
  let a = (g - cosine) / (g + cosine);
  let b = (cosine * (g + cosine) - 1.0) / (cosine * (g - cosine) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}

/// A ray after it has crossed a surface or bounced back from it.
struct Bend {
  direction: vec3f,
  inside: bool,
  /// Share of the light that is mirrored.
  mirrored: f32,
}

/// Send a ray through the surface. If it cannot leave the water, it is mirrored back into it.
fn bend(direction: vec3f, outward: vec3f, inside: bool) -> Bend {
  let n = select(outward, -outward, inside);
  let cosine = clamp(-dot(direction, n), 0.0, 1.0);
  let ratio = select(WATER_INDEX, 1.0 / WATER_INDEX, inside);
  let share = mirrored(cosine, ratio);
  if (share >= 1.0) {
    return Bend(reflect(direction, n), inside, 1.0);
  }
  let through = direction / ratio + n * (cosine / ratio - sqrt(1.0 - (1.0 - cosine * cosine) / (ratio * ratio)));
  return Bend(normalize(through), !inside, share);
}
