/*
 * The camera and a few numbers for one picture of the glass, filled by glass/picture.ts.
 */

struct Shot {
  eye: vec3f,
  /// Tangent of half the vertical field of view.
  tanHalf: f32,
  right: vec3f,
  aspect: f32,
  up: vec3f,
  /// Rays per pixel.
  samples: f32,
  forward: vec3f,
  /// How much more blue light is bent than red, 1 as in life. 0 draws all colours with one ray.
  dispersion: f32,
  size: vec2f,
  /// Brightness of the room and the sun, and of the bubbles.
  light: f32,
  sparkle: f32,
  /// What is drawn to the right of the divider, as in ui/views.ts: 0 beauty, 1 clay, 2 particles.
  mode: f32,
  /// Where the divider crosses the middle of the picture, in pixels, and how far it leans per pixel.
  split: f32,
  splitSlope: f32,
  /// Size of water particles in their view. 0 hides them.
  grainSize: f32,
  bubbleTint: vec3f,
  /// How solid bubbles look. 0 hides them.
  coverage: f32,
  /// 1 if there can be foam, which also stands above the water.
  foam: f32,
}

@group(1) @binding(0) var<uniform> shot: Shot;

fn shot_mode_at(pixel: vec2f) -> u32 {
  let divider = shot.split + (0.5 * shot.size.y - pixel.y) * shot.splitSlope;
  return select(u32(shot.mode), 0u, pixel.x < divider);
}
