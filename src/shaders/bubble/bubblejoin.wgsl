/*
 * Lays the bubbles over the picture of the basin.
 */

@group(0) @binding(0) var basinTexture: texture_2d<f32>;
@group(0) @binding(1) var filmTexture: texture_2d<f32>;

const EXPOSURE = 1.2;

@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let film = textureLoad(filmTexture, vec2i(pixel.xy), 0);
  let light = textureLoad(basinTexture, vec2i(pixel.xy), 0).rgb * (1.0 - film.a) + film.rgb;
  return vec4f(light * EXPOSURE * scene.look.y, 1.0);
}
