/*
 * The water around the bubbles as rays see it: a surface made of heights.
 */

/// Red: height, green and blue: slope along x and z, all in units of the simulation.
@group(2) @binding(2) var waterShape: texture_2d<f32>;
@group(2) @binding(3) var linearSampler: sampler;
/// Slopes of the rings of fallen drops (bubbleripples.wgsl).
@group(2) @binding(4) var rippleMap: texture_2d<f32>;
/// Share of sunlight that the bubbles let through, seen from the sun (bubbleshade.wgsl).
@group(2) @binding(5) var sunMask: texture_2d<f32>;

/// Height and slopes of the water, smoothly between grid points, with the fine rings of fallen drops
fn water_shape(p: vec3f) -> vec3f {
  let middle = from_middle(p);
  let uv = vec2f(middle.x, -middle.y) / INNER * 0.5 + 0.5;
  let last = vec2f(textureDimensions(waterShape)) - 1.0;
  let place = clamp(uv * last, vec2f(0), last - 1e-3);
  let i = vec2i(place);
  let f = place - floor(place);
  let a = mix(textureLoad(waterShape, i, 0).rgb, textureLoad(waterShape, i + vec2i(1, 0), 0).rgb, f.x);
  let b = mix(textureLoad(waterShape, i + vec2i(0, 1), 0).rgb, textureLoad(waterShape, i + vec2i(1, 1), 0).rgb, f.x);
  let rings = textureSampleLevel(rippleMap, linearSampler, uv, 0.0).rg;
  return mix(a, b, f.y) + vec3f(0.0, rings);
}

fn water_normal(p: vec3f) -> vec3f {
  let s = water_shape(p);
  return normalize(vec3f(-s.y, s.z, 1.0));
}

/// Distance along a ray coming from above to the water
fn hit_water(origin: vec3f, direction: vec3f) -> f32 {
  if (direction.z > -1e-4 || origin.z < WATER - 0.02) {
    return FAR;
  }
  var t = (WATER - origin.z) / direction.z;
  for (var i = 0; i < 4; i++) {
    let p = origin + direction * t;
    t = mix(t, (WATER + water_shape(p).x * SCALE - origin.z) / direction.z, 0.9);
  }
  let p = origin + direction * t;
  return select(t, FAR, t < 0.0 || any(abs(from_middle(p)) > vec2f(INNER)));
}
