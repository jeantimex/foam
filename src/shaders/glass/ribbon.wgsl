/*
 * Draws the falling stream as one smooth body. Particles in free fall all follow the same curve, so its shape is known
 * exactly, while a surface made from single particles is bumpy. Below, where the stream meets the water, the particles take over.
 *
 * When:   once per drawn frame, after the smoothing passes. Output: surfaceDensity.
 */
struct Jet {
  center: vec3f,
  radius: f32,
  velocity: vec3f,
  count: u32,
  before: u32,
  /// Width of the stream over its depth.
  flatness: f32,
  /// Seconds since the first water left the jug, and since the last.
  first: f32,
  last: f32,
}

@group(0) @binding(1) var<storage, read_write> surfaceDensity: array<f32>;
@group(0) @binding(2) var<uniform> jet: Jet;
@group(0) @binding(3) var<storage, read> cellCounts: array<u32>;

const EDGE = 0.27;
const SLOPE = 0.14;
const GRAVITY = 9.81;

/// Particles in the cell around a point, blended between two layers so that the stream does not end in steps.
fn count_at(p: vec3f) -> f32 {
  let height = p.z * params.invDx - 0.5;
  let top = vec3i(params.gridSize) - 1;
  let low = clamp(vec3i(vec2i(p.xy * params.invDx), i32(floor(height))), vec3i(0), top);
  let high = min(low + vec3i(0, 0, 1), top);
  return
    mix(
      f32(particle_count(cellCounts[cell_index(vec3u(low))])),
      f32(particle_count(cellCounts[cell_index(vec3u(high))])),
      fract(height),
    );
}

@compute @workgroup_size(4, 4, 4)
fn main(@builtin(global_invocation_id) voxel: vec3u) {
  if (any(voxel >= params.surfaceSize)) {
    return;
  }
  let p = (vec3f(voxel) + 0.5) * params.voxel;
  let fall = jet.center.z - p.z;
  if (fall < -0.1) {
    return;
  }
  // Time at which the stream passes this height, and where it is then.
  let down = -jet.velocity.z;
  let speed = sqrt(max(down * down + 2.0 * GRAVITY * fall, 0.01));
  let flight = (speed - down) / GRAVITY;
  let middle = jet.center.xy + jet.velocity.xy * flight;
  let start = length(jet.velocity);
  let now = length(vec2f(length(jet.velocity.xy), speed));
  // Falling water gets faster, so the stream gets thinner. It also twists and swells slowly on its way.
  let age = params.time - flight;
  let swell =
    1.0
      + 0.07 * noise(vec3f(age * 5.0, 1.7, flight * 2.0)) * smoothstep(0.0, 0.2, flight)
      + 0.05 * noise(vec3f(age * 13.0, 7.3, flight * 4.0)) * smoothstep(0.1, 0.4, flight);
  let radius = jet.radius * sqrt(start / now) * swell;
  let lean = speed / now;
  let turn = 0.35 * noise(vec3f(age * 2.6, 3.1, 0.0));
  let across = vec2f((p.x - middle.x) * lean, p.y - middle.y);
  let turned = vec2f(cos(turn) * across.x - sin(turn) * across.y, sin(turn) * across.x + cos(turn) * across.y);
  let stretched = turned / vec2f(sqrt(jet.flatness), 1.0 / sqrt(jet.flatness));
  let ratio = length(stretched) / radius;
  if (ratio > 2.2) {
    return;
  }
  // Distance to the side of an ellipse, near enough.
  let away = length(turned) * (1.0 - 1.0 / max(ratio, 1e-3));

  // Only while water is on its way here. Both ends are left to the particles.
  let there = smoothstep(0.02, 0.05, jet.first - flight) * smoothstep(0.02, 0.05, flight - jet.last);
  // And only in the air: as soon as there is other water around, the particles count.
  let center = vec3f(middle, p.z);
  let reach = 1.75 * radius + 1.5 * params.dx;
  var other = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let angle = f32(i) * 0.7853982;
    other += count_at(center + reach * vec3f(cos(angle), sin(angle), 0.0));
  }
  // The stream itself must have come this far too.
  let here = count_at(center) + count_at(center + vec3f(0, 0, params.dx)) + count_at(center - vec3f(0, 0, params.dx));
  let free = there * (1.0 - smoothstep(8.0, 26.0, other)) * smoothstep(0.0, 6.0, here);
  if (free <= 0.0) {
    return;
  }
  let place = (voxel.z * params.surfaceSize.y + voxel.y) * params.surfaceSize.x + voxel.x;
  let smoothed = clamp(EDGE - SLOPE * away / params.voxel, 0.0, 1.0);
  surfaceDensity[place] = mix(surfaceDensity[place], smoothed, free);
}
