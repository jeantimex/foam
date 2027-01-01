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
