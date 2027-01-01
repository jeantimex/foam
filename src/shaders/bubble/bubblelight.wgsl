/*
 * What the bubbles and their water mirror: the basin, the floor and the room, and where the sun shines.
 */

/// Share of the sun left after passing through the bubbles
fn bubble_shade(p: vec3f) -> f32 {
  if (p.y > INNER - 1e-3) {
    return 1.0;
  }
  return textureSampleLevel(sunMask, linearSampler, sun_window(p), 0.0).r;
}

/// Sunlight on a surface that is not in the shadow of steel. Under water it arrives by way of the photon map.
fn direct_sun(p: vec3f, n: vec3f, checkWater: bool) -> f32 {
  let sunny = dot(n, SUN);
  let sunken = p.z < WATER && all(abs(from_middle(p)) <= vec2f(INNER + 1e-3));
  if (sunny <= 0.0 || (checkWater && sunken) || sun_blocked(p)) {
    return 0.0;
  }
  return sunny * bubble_shade(p);
}

/// The steel below the surface. A ray that starts at the very edge of the water can miss it; start that one
/// a little further in.
struct Below {
  hit: Hit,
  p: vec3f,
}

fn steel_below(p: vec3f, direction: vec3f) -> Below {
  var start = p;
  var hit = hit_steel(start, direction, FAR);
  if (hit.distance >= FAR) {
    start = vec3f(clamp(from_middle(p), vec2f(0.002 - INNER), vec2f(INNER - 0.002)) + vec2f(MIDDLE, 0), p.z);
    hit = hit_steel(start, normalize(vec3f(direction.xy, min(direction.z, -0.05))), FAR);
    hit.distance = min(hit.distance, 1.0);
  }
  return Below(hit, start + direction * hit.distance);
}

/// Whatever lies along a ray, leaving out the water and fine detail
fn simple_scene(origin: vec3f, direction: vec3f, blur: f32) -> vec3f {
  let hit = hit_steel(origin, direction, FAR);
  let floorDistance = hit_ground(origin, direction);
  let mixer = fixture_distance(origin, direction, min(hit.distance, floorDistance));
  if (mixer < FAR) {
    return reflected_fixture(origin, direction, mixer);
  }
  if (hit.distance < floorDistance) {
    return matt_steel(hit, origin + direction * hit.distance, steel_normal(hit.face, direction), false, true);
  }
  if (floorDistance < FAR) {
    return ground_glow(origin + direction * floorDistance, direction);
  }
  return surroundings(direction, blur);
}

/// The same with water, for what a bubble mirrors
fn scene_with_water(origin: vec3f, direction: vec3f, blur: f32) -> vec3f {
  var start = origin;
  var ray = direction;
  var below = vec3f(0);
  var share = 1.0;
  let water = hit_water(origin, direction);
  if (water < FAR && hit_steel(origin, direction, FAR).distance >= water) {
    start = origin + direction * water;
    let n = water_normal(start);
    let bent = bend(direction, n, false);
    let bed = steel_below(start, bent.direction);
    below = matt_steel(bed.hit, bed.p, steel_normal(bed.hit.face, bent.direction), true, true);
    ray = reflect(direction, n);
    share = bent.mirrored;
  }
  // Called in one place only, because it is long and compilers copy it to each.
  return mix(below, simple_scene(start, ray, blur), share);
}

/// The sun's disc, a little widened, with its true total light
fn sun_disc(direction: vec3f) -> vec3f {
  return SUNLIGHT / (PI * 0.016 * 0.016) * smoothstep(0.99981, 0.99993, dot(direction, SUN));
}
