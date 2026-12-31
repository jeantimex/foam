/*
 * The shape of the tumbler for the solver and the renderer: a table of distances, made by glass/shape.ts, that is turned
 * around the vertical axis. Needs glassplace.wgsl.
 */

/// Per entry: distance to the glass, negative inside it; the direction away from it, along radius and height; and
/// distance to its inner side, positive in the room for the water.
@group(0) @binding(11) var<storage, read> glassShape: array<vec4f>;

const SHAPE_CELL = 0.002;
const SHAPE_SIZE = vec2u(256u, 640u);
const SHAPE_BOTTOM = -0.05;

struct GlassPoint {
  /// Metres to the nearest side of the glass, negative inside the wall.
  distance: f32,
  /// Unit vector away from the glass.
  normal: vec3f,
  /// Metres to the inner side, positive in the room for the water.
  room: f32,
}

fn glass_at(p: vec3f) -> GlassPoint {
  let radius = length(p.xy);
  let place = vec2f(radius, p.z - SHAPE_BOTTOM) / SHAPE_CELL;
  let inside = clamp(place, vec2f(0), vec2f(SHAPE_SIZE) - 1.01);
  let base = vec2u(inside);
  let f = inside - vec2f(base);
  let i = base.y * SHAPE_SIZE.x + base.x;
  let entry =
    mix(
      mix(glassShape[i], glassShape[i + 1u], f.x),
      mix(glassShape[i + SHAPE_SIZE.x], glassShape[i + SHAPE_SIZE.x + 1u], f.x),
      f.y,
    );
  let beyond = length(place - inside) * SHAPE_CELL;
  let outward = p.xy / max(radius, 1e-6);
  return GlassPoint(entry.x + beyond, normalize(vec3f(outward * entry.y, entry.z) + vec3f(0, 0, 1e-6)), entry.w);
}
