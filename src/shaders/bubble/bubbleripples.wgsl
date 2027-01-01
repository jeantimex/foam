/*
 * Rings where drops have hit the water, too fine for the simulated surface. Each is drawn as a square that adds its
 * slopes to a map of the whole basin.
 */

/// How fast a ring widens, its wavelength and width, and how quickly it fades, in units and seconds
const RING_SPEED = 0.34;
const RING_LENGTH = 0.062;
const RING_WIDTH = 0.05;
const RING_FADE = 0.36;

struct RippleOut {
  @builtin(position) position: vec4f,
  @location(0) from_middle: vec2f,
  @location(1) @interpolate(flat) age: f32,
  @location(2) @interpolate(flat) size: f32,
}

/// `impact`: x and z on the water, time, and radius of the drop
@vertex
fn rippleVertex(@builtin(vertex_index) i: u32, @location(0) impact: vec4f) -> RippleOut {
  let age = scene.screen.z - impact.z;
  let alive = age >= 0.0 && age < 5.0 * RING_FADE;
  let reach = select(0.0, RING_SPEED * age + 2.5 * RING_WIDTH, alive);
  let offset = (vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0) * reach;
  let place = (impact.xy + offset) / scene.mode.z;
  return RippleOut(vec4f(place.x, -place.y, 0.5, 1.0), offset, age, impact.w);
}

@fragment
fn rippleFragment(in: RippleOut) -> @location(0) vec4f {
  let r = length(in.from_middle);
  let behind = r - RING_SPEED * in.age;
  let packet = exp(-(behind * behind) / (RING_WIDTH * RING_WIDTH));
  let strength = 22.0 * in.size * exp(-in.age / RING_FADE) * smoothstep(0.0, 0.04, in.age);
  // No slope in the very middle, where its direction is undefined
  let slope = strength * packet * sin(behind * 6.2831853 / RING_LENGTH) * smoothstep(0.0, 0.02, r);
  return vec4f(in.from_middle / max(r, 1e-5) * slope, 0.0, 1.0);
}
