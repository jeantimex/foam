/*
 * A soft glow around bright light, as in a real lens.
 */

@group(0) @binding(0) var sharpTexture: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;

@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(sharpTexture));
  // This picture is a quarter as wide and high.
  let uv = pixel.xy * 4.0 / size;
  var sum = vec3f(0);
  var total = 0.0;
  let radius = vec2f(size.y / size.x, 1.0) * 0.03;
  for (var i = 0; i < 48; i++) {
    let r = sqrt((f32(i) + 0.5) / 48.0);
    let a = f32(i) * 2.3999632;
    let w = exp(-4.0 * r * r);
    sum += w * textureSampleLevel(sharpTexture, linearSampler, uv + vec2f(cos(a), sin(a)) * r * radius, 0.0).rgb;
    total += w;
  }
  return vec4f(sum / total, 1.0);
}
