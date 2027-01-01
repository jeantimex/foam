/*
 * From light to colours on the screen.
 */

@group(0) @binding(0) var sharpTexture: texture_2d<f32>;
@group(0) @binding(1) var glowTexture: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;

@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = pixel.xy / vec2f(textureDimensions(sharpTexture));
  var c =
    mix(
      textureSampleLevel(sharpTexture, linearSampler, uv, 0.0).rgb,
      textureSampleLevel(glowTexture, linearSampler, uv, 0.0).rgb,
      0.035,
    );
  // True to the light up to 0.7, then easing toward white
  let bright = max(c - 0.7, vec3f(0));
  c = min(c, vec3f(0.7)) + 0.3 * (1.0 - exp(-bright / 0.3));
  c = select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c < vec3f(0.0031308));
  let noise = fract(sin(dot(pixel.xy, vec2f(12.9898, 78.233))) * 43758.5453);
  return vec4f(c + (noise - 0.5) / 255.0, 1.0);
}
