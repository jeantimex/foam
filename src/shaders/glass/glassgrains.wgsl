/*
 * The particles view of the glass: every particle of the water and every tiny bubble as a disc, where the solver has it. Nothing is
 * bent by glass or water here.
 *
 * Water would hide the bubbles in it, so bubbles are drawn in front of all water. Among themselves the nearest wins.
 */
@group(0) @binding(1) var<storage, read> particles: array<Particle>;
@group(0) @binding(2) var<storage, read> fizz: array<Fizz>;

struct Grain {
  @builtin(position) position: vec4f,
  @location(0) corner: vec2f,
  @location(1) color: vec3f,
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) i: u32) -> Grain {
  var out: Grain;
  out.position = vec4f(2, 2, 2, 1);
  let isWater = i < params.maxParticles;
  var p: vec3f;
  var radius: f32;
  if (isWater) {
    p = particles[i].position;
    radius = params.dx * 0.23 * shot.grainSize;
    if (p.x <= 0.0 || radius <= 0.0) {
      return out;
    }
    out.color = vec3f(0.025, 0.29, 0.65);
  } else {
    let bubble = fizz[i - params.maxParticles];
    p = bubble.position;
    radius = bubble.radius;
    if (radius <= 0.0 || shot.coverage <= 0.0) {
      return out;
    }
    out.color = vec3f(0.19, 1.0, 0.76);
  }
  let fromEye = p + TANK_ORIGIN - shot.eye;
  let depth = dot(fromEye, shot.forward);
  if (depth < 0.01) {
    return out;
  }
  let pixel = 2.0 * shot.tanHalf / shot.size.y;
  let middle = vec2f(dot(fromEye, shot.right), dot(fromEye, shot.up)) / (depth * pixel);
  out.corner = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  // Specks smaller than a pixel would flicker. Water keeps its size among them, so that the slider can thin it out.
  let least = select(1.2, 0.85 * min(shot.grainSize, 1.0), isWater);
  let at = middle + out.corner * max(least, radius / (depth * pixel));
  let near = depth / (depth + 1.0);
  out.position = vec4f(at / shot.size * 2.0, select(0.5 * near, 0.5 + 0.5 * near, isWater), 1);
  return out;
}

@fragment
fn fs(in: Grain) -> @location(0) vec4f {
  let r2 = dot(in.corner, in.corner);
  if (r2 > 1.0 || shot_mode_at(in.position.xy) != 2u) {
    discard;
  }
  let light = in.color * (0.25 + 0.85 * sqrt(1.0 - r2) + 0.25 * in.corner.y);
  return vec4f(develop(light.r), develop(light.g), develop(light.b), 1);
}
