/*
 * The basin, the floor and the water around the bubbles, by following a few rays per pixel.
 */

/// The bubbles as the water mirrors them: light, and the share that they hide.
@group(2) @binding(6) var mirrorTexture: texture_2d<f32>;

// Cap the glossy reflection loop on Lite. Other levels keep the steel and wood sample counts.
override reflectionLimit: u32 = 24u;

struct Look {
  color: vec3f,
  /// To the steel or the tap in metres.
  distance: f32,
}

fn look(eye: vec3f, view: vec3f, uv: vec2f, turn: f32, jitter: f32) -> Look {
  var direction = view;
  var hit = hit_steel(eye, direction, FAR);
  let nearest = hit.distance;
  let floorDistance = hit_ground(eye, direction);
  let water = hit_water(eye, direction);
  let mixer = fixture_distance(eye, direction, min(water, min(hit.distance, floorDistance)));
  if (mixer < FAR) {
    return Look(reflected_fixture(eye, direction, mixer), mixer);
  }
  if (min(water, min(hit.distance, floorDistance)) >= FAR) {
    return Look(surroundings(direction, 0.0), FAR);
  }

  // Light on top of what the surface sends, and the share of the surface's own light that gets here.
  var above = vec3f(0);
  var share = vec3f(1);
  var p = eye + direction * min(hit.distance, floorDistance);
  let isWater = water < hit.distance;
  if (isWater) {
    p = eye + direction * water;
    let n = water_normal(p);
    let bent = bend(direction, n, false);
    let out = reflect(direction, n);
    // The bubbles' mirror image was drawn for flat water, so shift it by the slope.
    let shift = vec2f(dot(n, shot.right), dot(n.xy, normalize(direction.xy)) * 0.6);
    let image =
      textureSampleLevel(mirrorTexture, linearSampler, uv + 0.16 * shift * vec2f(1.0 / shot.aspect, -1.0), 0.0);
    above = simple_scene(p, out, 0.0);
    if (!sun_blocked(p)) {
      above += min(sun_disc(out), vec3f(200));
    }
    above = (above * (1.0 - image.a) + image.rgb) * bent.mirrored;
    let below = steel_below(p, bent.direction);
    hit = below.hit;
    p = below.p;
    direction = bent.direction;
    // Clear water takes away a little red.
    share = exp(-hit.distance * vec3f(0.42, 0.10, 0.07)) * (1.0 - bent.mirrored);
  }
  var surface: Surface;
  if (isWater || hit.distance < floorDistance) {
    surface = steel_surface(hit, p, direction, isWater, turn);
  } else {
    surface = ground_surface(p, direction, jitter);
  }
  surface.count = min(surface.count, reflectionLimit);
  return Look(above + share * surface_light(surface), nearest);
}

struct Seen {
  @location(0) color: vec4f,
  /// To the steel or the tap in metres, which hides bubbles behind it.
  @location(1) distance: f32,
}

@fragment
fn main(@builtin(position) pixel: vec4f) -> Seen {
  // Interleaved gradient noise: neighbouring pixels get values that are far apart.
  let random = fract(52.9829189 * fract(dot(floor(pixel.xy), vec2f(0.06711056, 0.00583715))));
  var sum = vec3f(0);
  var nearest = FAR;
  for (var i = 0u; i < shot.samples; i++) {
    let uv = (floor(pixel.xy) + fract(f32(i) * vec2f(0.7548777, 0.5698403) + 0.25)) / shot.resolution;
    let place = uv * vec2f(2, -2) + vec2f(-1, 1);
    let direction =
      normalize(shot.forward + shot.tanHalfHeight * (place.x * shot.aspect * shot.right + place.y * shot.up));
    let seen = look(shot.eye, direction, uv, 0.31 * f32(i), fract(0.15 * random + f32(i) * 0.38));
    if (i == 0u) {
      nearest = seen.distance;
    }
    // A single glint must not outshine all other samples of its pixel.
    sum += min(seen.color, vec3f(12));
  }
  return Seen(vec4f(sum / f32(shot.samples), 1.0), nearest);
}
