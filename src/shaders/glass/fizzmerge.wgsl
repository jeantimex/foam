/*
 * Lets tiny bubbles that touch become one, as coalesce.wgsl does under the tap. Nothing pulls them together: they meet
 * because currents crowd them, and because large ones rise faster and catch up with small ones.
 *
 * When:   every step, after the bubbles have moved: pair, then merge.
 * A grid that is shifted in every step puts at most two bubbles into each bucket, so one thread owns both. Pairs that are missed in
 * one step are found in another, while they still touch.
 */
@group(0) @binding(1) var<storage, read_write> fizz: array<Fizz>;
@group(0) @binding(2) var<uniform> fizzSettings: FizzSettings;
/// Two places per bucket: a changing priority in the upper half, a slot in the lower. 0 is empty.
@group(0) @binding(3) var<storage, read_write> fizzPairs: array<atomic<u32>>;

/// Edges of the grid's cells in metres. They take turns, for small bubbles and for those that have grown.
const FINE = 0.012;
const COARSE = 0.03;
/// Radii in metres from which a bubble begins to count as large, and from which it does.
const GROWN = vec2f(0.004, 0.008);
/// Walls in foam last: how much less readily bubbles merge there.
const FOAM_JOINS = 0.03;

@compute @workgroup_size(256)
fn pair(@builtin(global_invocation_id) id: vec3u) {
  let slot = list_index(id);
  if (slot >= arrayLength(&fizz) || fizz[slot].radius <= 0.0) {
    return;
  }
  let step = params.stepIndex;
  let cell = select(FINE, COARSE, step % 4u == 0u);
  let bucket = meeting_bucket(fizz[slot].position, cell, step, arrayLength(&fizzPairs) / 2u);
  let random = hash3(i32(slot), i32(step), 91);
  atomicMax(&fizzPairs[2u * bucket + (random & 1u)], max(0x10000u, random & 0xffff0000u) | slot);
}

@compute @workgroup_size(256)
fn merge(@builtin(global_invocation_id) id: vec3u) {
  let bucket = list_index(id);
  if (2u * bucket >= arrayLength(&fizzPairs)) {
    return;
  }
  // Leave the bucket empty for the next step.
  let first = atomicExchange(&fizzPairs[2u * bucket], 0u);
  let second = atomicExchange(&fizzPairs[2u * bucket + 1u], 0u);
  if (first == 0u || second == 0u) {
    return;
  }
  let a = fizz[first & 0xffffu];
  let b = fizz[second & 0xffffu];
  let radii = vec2f(a.radius, b.radius);
  let grown = mix(1.0, fizzSettings.growth, smoothstep(GROWN.x, GROWN.y, max(a.radius, b.radius)));
  // Life only runs out near the surface.
  let inFoam = select(1.0, FOAM_JOINS, fizzSettings.holds > 0.0 && min(a.life, b.life) < 1.0);
  let rate =
    fizzSettings.merging
      * grown
      * inFoam
      * joining_rate(bubble_rules(), b.position - a.position, a.velocity - b.velocity, radii);
  if (hash1(first ^ second ^ params.stepIndex) >= rate * params.dt) {
    return;
  }
  let gas = radii * radii * radii;
  let share = gas.y / (gas.x + gas.y);
  fizz[first & 0xffffu] =
    Fizz(
      mix(a.position, b.position, share),
      joined_radius(radii),
      mix(a.velocity, b.velocity, share),
      max(a.life, b.life),
    );
  fizz[second & 0xffffu].radius = 0.0;
}
