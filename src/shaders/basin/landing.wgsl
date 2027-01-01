/*
 * Collects sunlight that has come through water, where it lands on the steel. steel.wgsl reads the result.
 */

/// Landed photons in fixed point, 4096 = one.
@group(0) @binding(1) var<storage, read_write> photonSums: array<atomic<u32>>;

/// Spread a photon over the patch that its ray stands for: rays that hit a wall at a flat angle land far apart,
/// and so do rays that several surfaces have scattered.
fn land(hit: Hit, direction: vec3f, energy: f32, crossings: i32) {
  let face = faces[hit.face];
  let texels = f32(PHOTON_TILE) / vec2f(length(face.u), length(face.v));
  // On water, the rays of the slanting sun lie further apart than across the beam, and they stay so below it.
  let stretch = max(1.0 / max(abs(dot(direction, face.normal)), 0.1), select(1.0, 1.0 / SUN.z, crossings > 0));
  // Half the width of the patch in texels.
  let scatter = 1.0 + 1.2 * f32(crossings - 1);
  let reach = clamp(1.1 * shot.photonSpacing * stretch * scatter * texels, vec2f(1), vec2f(12));
  let place = hit.uv * f32(PHOTON_TILE) - 0.5;
  let low = vec2i(ceil(place - reach));
  let high = vec2i(floor(place + reach));
  for (var y = low.y; y <= high.y; y++) {
    for (var x = low.x; x <= high.x; x++) {
      if (min(x, y) < 0 || max(x, y) >= i32(PHOTON_TILE)) {
        continue;
      }
      let weights = (1.0 - abs(vec2f(vec2i(x, y)) - place) / reach) / reach;
      let index = (hit.face * PHOTON_TILE + u32(y)) * PHOTON_TILE + u32(x);
      atomicAdd(&photonSums[index], u32(energy * weights.x * weights.y * 4096.0));
    }
  }
}
