/*
 * The bubbles as the sun sees them, to work out their shadow. Every film in the way takes its share of the light.
 */

struct SunOut {
  @builtin(position) position: vec4f,
  @location(0) normal: vec3f,
  @location(1) edge: f32,
}

@vertex
fn sunVertex(
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) thickness: f32,
  @location(3) edge: f32,
) -> SunOut {
  let uv = sun_window(to_scene(p));
  return SunOut(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.5, 1.0), to_scene_direction(n), edge);
}

@fragment
fn sunFragment(in: SunOut) -> @location(0) vec4f {
  if (in.edge < 0.0) {
    discard;
  }
  let face = mirrored(abs(dot(normalize(in.normal), SUN)), WATER_INDEX);
  return vec4f(vec3f(1.0 - 2.0 * face / (1.0 + face)), 1.0);
}
