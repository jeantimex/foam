/*
 * Sunlight through water. Its curved surface gathers light in some places and leaves others darker, which gives the
 * dancing lines on the floor of a pool, and soft shadows under thin splashes.
 *
 * When:   once per drawn frame, after the surface is built. The CPU clears photonSums before.
 * Output: photonSums, one tile per face: how much light has landed on every texel.
 *
 * The sun sends one ray through every point of a fine grid that covers the scene. Rays that never touch water are
 * dropped: plain sunlight has sharp shadows and is added while shading.
 */

/// Landed photons in fixed point, 4096 = one.
@group(0) @binding(1) var<storage, read_write> photonSums: array<atomic<u32>>;

const MOST_SURFACES = 6;

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= shot.photonGrid)) {
    return;
  }
  let middle = TANK_ORIGIN + 0.5 * vec3f(params.gridSize) * params.dx;
  let offset = (vec2f(id.xy) + 0.5 - 0.5 * vec2f(shot.photonGrid)) * shot.photonSpacing;
  var origin = middle + tangents(SUN) * offset + 3.0 * SUN;
  var direction = -SUN;
  var inside = false;
  var energy = 1.0;

  for (var i = 0; i <= MOST_SURFACES; i++) {
    let hit = hit_steel(origin, direction, FAR);
    let skipped = select(0.0, 0.5 * params.voxel, i > 0);
    let water = hit_water_before(origin, direction, hit, hit.distance, inside, skipped);
    if (fixture_distance(origin, direction, min(water, hit.distance)) < FAR) {
      return;
    }
    if (water >= hit.distance) {
      // Only on the side where the light comes from.
      if (i > 0 && hit.distance < FAR && sink_distance(origin) > 0.0) {
        land(hit, direction, energy, i);
      }
      return;
    }
    let p = origin + direction * water;
    // Where water ends right on the steel, rounding errors could carry a photon through it.
    if (sink_distance(p) < 0.0005) {
      return;
    }
    let bent = bend(direction, water_normal(p), inside);
    if (bent.inside != inside) {
      energy *= 1.0 - bent.mirrored;
    }
    origin = p;
    direction = bent.direction;
    inside = bent.inside;
  }
}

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
