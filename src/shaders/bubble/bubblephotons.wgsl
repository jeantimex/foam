/*
 * Sunlight by way of the water around the bubbles. Its surface gathers light into bright lines on the floor and,
 * mirrored, on the walls. One ray for every point of an even grid that faces the sun.
 */

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= shot.photonGrid)) {
    return;
  }
  let uv = (vec2f(id.xy) + 0.5) / vec2f(shot.photonGrid);
  let start = vec3f(MIDDLE, 0, WATER) + tangents(SUN) * ((2.0 * uv - 1.0) * SUN_WINDOW) + 3.0 * SUN;
  let water = hit_water(start, -SUN);
  if (water >= FAR || hit_steel(start, -SUN, FAR).distance < water) {
    return;
  }
  let p = start - SUN * water;
  if (fixture_distance(p, SUN, FAR) < FAR) {
    return;
  }
  let bent = bend(-SUN, water_normal(p), false);
  let energy = textureSampleLevel(sunMask, linearSampler, uv, 0.0).r;
  send(p, bent.direction, energy * (1.0 - bent.mirrored));
  send(p, reflect(-SUN, water_normal(p)), energy * bent.mirrored);
}

/// Let light fall on the steel it meets.
fn send(origin: vec3f, direction: vec3f, energy: f32) {
  let hit = hit_steel(origin, direction, FAR);
  if (hit.distance < FAR) {
    land(hit, direction, energy, 1);
  }
}
