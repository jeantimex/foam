/*
 * Where the bubbles and their water lie in the scene. Keep in step with bubble/place.ts.
 */

/// Middle of the basin along x, and half its inner width.
const MIDDLE = -0.0237;
const INNER = 0.5307;
/// Metres per unit of the simulation, and height of the still water.
const SCALE = 0.5307 / 4.0;
const WATER = -0.0957 + 1.05 * SCALE;
/// Half the size of the window of sunlight that falls on the water, seen from the sun.
const SUN_WINDOW = vec2f(0.66, 0.42);

/// From the simulation's place to that in the scene.
fn to_scene(p: vec3f) -> vec3f {
  return vec3f(p.x, -p.z, p.y) * SCALE + vec3f(MIDDLE, 0, WATER);
}

fn to_scene_direction(d: vec3f) -> vec3f {
  return vec3f(d.x, -d.z, d.y);
}

/// Place relative to the middle of the basin, seen from above.
fn from_middle(p: vec3f) -> vec2f {
  return p.xy - vec2f(MIDDLE, 0);
}

/// Place in the window of sunlight, 0 to 1.
fn sun_window(p: vec3f) -> vec2f {
  return 0.5 + 0.5 * ((p - vec3f(MIDDLE, 0, WATER)) * tangents(SUN)) / SUN_WINDOW;
}
