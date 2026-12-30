/*
 * Smooths jagged edges in the finished picture: fast approximate anti-aliasing after Timothy Lottes (FXAA). It looks for edges
 * in brightness and blends along them. The foam needs this most, because it is drawn with one sample per pixel.
 */

@group(0) @binding(0) var finishedTexture: texture_2d<f32>;
@group(0) @binding(1) var linearSampler: sampler;

/// Smallest difference in brightness that counts as an edge, relative to the brightest pixel around and in absolute terms.
const EDGE_SHARE = 0.10;
const EDGE_LEAST = 0.03;

@vertex
fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0, 1);
}

fn color_at(uv: vec2f) -> vec3f {
  return textureSampleLevel(finishedTexture, linearSampler, uv, 0.0).rgb;
}

fn brightness(color: vec3f) -> f32 {
  return dot(color, vec3f(0.299, 0.587, 0.114));
}

@fragment
fn fs(@builtin(position) position: vec4f) -> @location(0) vec4f {
  let texel = 1.0 / vec2f(textureDimensions(finishedTexture));
  let uv = position.xy * texel;
  let middle = color_at(uv);
  let m = brightness(middle);

  // The four corners of the pixel, each the mean of four pixels.
  let a = brightness(color_at(uv + vec2f(-0.5, -0.5) * texel));
  let b = brightness(color_at(uv + vec2f(0.5, -0.5) * texel));
  let c = brightness(color_at(uv + vec2f(-0.5, 0.5) * texel));
  let d = brightness(color_at(uv + vec2f(0.5, 0.5) * texel));
  let low = min(m, min(min(a, b), min(c, d)));
  let high = max(m, max(max(a, b), max(c, d)));
  if (high - low < max(EDGE_LEAST, high * EDGE_SHARE) * 0.5) {
    return vec4f(middle, 1);
  }

  // Blend along the edge, which runs at a right angle to the slope of the brightness.
  var along = vec2f((c + d) - (a + b), (a + c) - (b + d));
  let least = min(abs(along.x), abs(along.y)) + max((a + b + c + d) * 0.03, 0.008);
  along = clamp(along / least, vec2f(-6), vec2f(6)) * texel;
  let near = 0.5 * (color_at(uv - along / 6.0) + color_at(uv + along / 6.0));
  let wide = 0.5 * near + 0.25 * (color_at(uv - along * 0.5) + color_at(uv + along * 0.5));
  let w = brightness(wide);
  return vec4f(select(wide, near, w < low || w > high), 1);
}
