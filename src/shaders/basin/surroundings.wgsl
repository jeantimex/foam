/*
 * The surroundings of the basin: a photograph of a bright room, looked up by direction. Shared by the light on the
 * scene (daylight.wgsl) and the foam (basinfoam.wgsl).
 */

/// The surroundings, once around and from top to bottom. The smaller versions serve as blurred ones.
@group(1) @binding(5) var environmentTexture: texture_2d<f32>;
/// Repeats at the edges.
@group(1) @binding(2) var wrapSampler: sampler;

/// Two pi.
const FULL_TURN = 6.2831853;

/// Light from the surroundings in a direction. `blur` halves the resolution with every whole number.
fn surroundings(direction: vec3f, blur: f32) -> vec3f {
  let uv =
    vec2f(
      0.5 - atan2(direction.y, direction.x) / FULL_TURN,
      0.5 - asin(clamp(direction.z, -1.0, 1.0)) / (0.5 * FULL_TURN),
    );
  return textureSampleLevel(environmentTexture, wrapSampler, uv, blur).rgb;
}
