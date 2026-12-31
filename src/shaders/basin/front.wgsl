/*
 * The nearest surface at each pixel. The foam passes of the sea need it, to put foam on the water and to hide what is
 * behind something else (specks.wgsl, pits.wgsl).
 *
 * Output: the normal of the water, with 0 in w where there is none, and otherwise 1 plus the share of direct sun that gets
 * there; the distance from the eye.
 */

struct Front {
  @location(0) normal: vec4f,
  @location(1) distance: f32,
}

@fragment
fn main(@builtin(position) pixel: vec4f) -> Front {
  let place = pixel.xy / shot.resolution * vec2f(2, -2) + vec2f(-1, 1);
  let direction =
    normalize(shot.forward + shot.tanHalfHeight * (place.x * shot.aspect * shot.right + place.y * shot.up));
  let hit = hit_steel(shot.eye, direction, FAR);
  let scene = min(hit.distance, hit_ground(shot.eye, direction));
  let mixer = fixture_distance(shot.eye, direction, scene);
  let solid = min(scene, mixer);
  let water = hit_water(shot.eye, direction, solid, false, 0.0);
  let mode = shot_mode_at(pixel.xy);
  if (mixer < scene && water >= solid) {
    let normal = fixture_normal(shot.eye + direction * solid - params.outlet.xyz);
    return Front(vec4f(normal, select(-1.0, solid, mode == 2u)), solid);
  }
  if (mode == 2u) {
    // Keep the water depth for picking and the solid depth for sprite clipping.
    let n = select(vec3f(0, 0, 1), faces[hit.face].normal, hit.distance == solid);
    return Front(vec4f(n, solid), min(water, solid));
  }
  if (water >= solid) {
    if (mode == 0u) {
      return Front(vec4f(0), solid);
    }
    let n = select(vec3f(0, 0, 1), faces[hit.face].normal, hit.distance == solid);
    return Front(vec4f(select(n, -n, dot(n, direction) > 0.0), 0), solid);
  }
  let p = shot.eye + direction * water;
  let sun = select(1.0, 0.0, sun_blocked(p));
  return Front(vec4f(water_normal(p), 1.0 + sun), water);
}
