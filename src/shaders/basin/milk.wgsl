/*
 * Clouds of bubbles under water. Single ones are too many and too small to follow with rays, but together they scatter
 * light, which makes the water milky. The same as in the sea (waterlook.wgsl).
 */

/// Red: bubbles per cubic centimetre (volume.wgsl).
@group(1) @binding(9) var volumeTexture: texture_3d<f32>;

/// Bubbles are seen up to this depth along a ray, in metres.
const MILK_REACH = 0.6;

/// Light that they send back.
const MILK_LIGHT = vec3f(0.36, 0.45, 0.50);

/// What a stretch of milky water adds to a ray, and in w the share of light from behind that still gets through.
fn milk(origin: vec3f, direction: vec3f, distance: f32, jitter: f32) -> vec4f {
  if (shot.foamCover == 0.0) {
    return vec4f(0, 0, 0, 1);
  }
  let size = vec3f(textureDimensions(volumeTexture)) * 2.0 * params.dx;
  let reach = min(distance, MILK_REACH);
  var color = vec3f(0);
  var left = 1.0;
  for (var i = 0; i < 8; i++) {
    let p = origin + direction * (reach * (f32(i) + jitter) / 8.0);
    let count =
      select(0.4, 0.4 / TAP_PARCELS, params.outlet.w > 0.0)
        * shot.foamCover
        * textureSampleLevel(volumeTexture, linearSampler, (p - TANK_ORIGIN) / size, 0.0).r;
    // It levels off, so that dense clouds do not turn into solid white.
    let through = exp(-count / (1.0 + 0.012 * count) * reach / 8.0);
    var transmission = through;
    var scattered = MILK_LIGHT;
    if (params.outlet.w > 0.0) {
      // Unresolved microbubbles of the aerated jet. rising.wgsl draws the larger ones.
      transmission = pow(through, 0.3 + 0.7 * params.jet.x);
      scattered = vec3f(0.68, 0.66, 0.61);
    }
    color += left * (1.0 - transmission) * scattered;
    left *= transmission;
  }
  return vec4f(color, left);
}
