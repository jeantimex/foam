/*
 * Shows another view to the right of the divider.
 */

@group(0) @binding(0) var plainTexture: texture_2d<f32>;

@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  if (pixel.x < scene.look.z + (0.5 * scene.screen.y - pixel.y) * scene.look.w) {
    discard;
  }
  return textureLoad(plainTexture, vec2i(pixel.xy), 0);
}
