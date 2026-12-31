// A moving 3D grid samples disjoint encounters below the free surface.
// Each bubble enters exactly one bucket and one lane, so a single thread
// owns both updates. A hash collision can miss a pair but cannot join
// distant bubbles: contact is tested in metres before combining volumes.
@group(0) @binding(1) var<storage, read_write> whitewater: array<Whitewater>;
@group(0) @binding(2) var<storage, read_write> airVolume: array<f32>;
@group(0) @binding(3) var<storage, read_write> airPairs: array<atomic<u32>>;

/// Rounds within one step look at different grids, from fine to coarse, so that crowds and large bubbles both meet.
override ROUND: u32 = 0u;

@compute @workgroup_size(256)
fn pair_air(@builtin(global_invocation_id) invocation: vec3u) {
  let i = list_index(invocation);
  if (i >= arrayLength(&whitewater)) {
    return;
  }
  let p = whitewater[i];
  // Under the tap those that wait below the raft for room to surface keep merging as well.
  let kind = p.bits & 3u;
  let eligible = kind == 2u || (kind == 1u && params.outlet.w > 0.0);
  if (p.life <= 0.0 || !eligible || airVolume[i] <= 0.0) {
    return;
  }
  let step = params.stepIndex * 4u + ROUND;
  let cell = select(0.004, 0.005 * pow(1.7, f32(ROUND)), params.outlet.w > 0.0);
  let bucket = meeting_bucket(p.position, cell, step, arrayLength(&airPairs) / 2u);
  let random = hash3(i32(i), i32(step), 91);
  // 18 bits for a slot, 14 for a changing priority. Reserve zero for empty.
  let candidate = max(0x40000u, random & 0xfffc0000u) | i;
  atomicMax(&airPairs[2u * bucket + (random & 1u)], candidate);
}

@compute @workgroup_size(256)
fn merge_air(@builtin(global_invocation_id) invocation: vec3u) {
  let bucket = list_index(invocation);
  if (2u * bucket >= arrayLength(&airPairs)) {
    return;
  }
  let a = atomicLoad(&airPairs[2u * bucket]);
  let b = atomicLoad(&airPairs[2u * bucket + 1u]);
  // Leave the bucket empty for the next round.
  atomicStore(&airPairs[2u * bucket], 0u);
  atomicStore(&airPairs[2u * bucket + 1u], 0u);
  if (a == 0u || b == 0u) {
    return;
  }
  let i = a & 0x3ffffu;
  let j = b & 0x3ffffu;
  let p = whitewater[i];
  let q = whitewater[j];
  let volumes = vec2f(airVolume[i], airVolume[j]);
  let radii = pow(volumes, vec2f(1.0 / 3.0));
  let total = volumes.x + volumes.y;
  let rules = bubble_rules();
  let rate = controls.mergeRate * joining_rate(rules, q.position - p.position, p.velocity - q.velocity, radii);
  if (hash1(a ^ b ^ (params.stepIndex * 4u + ROUND)) >= rate * params.dt) {
    return;
  }
  let share = volumes.y / total;
  whitewater[i].position = mix(p.position, q.position, share);
  whitewater[i].velocity = mix(p.velocity, q.velocity, share);
  whitewater[i].life = max(p.life, q.life);
  // Carry relative radius in the six spare bits for buoyancy. The exact
  // gas amount (radius cubed) stays in airVolume until a cap is exposed.
  let radius = joined_radius(radii);
  whitewater[i].bits = whitewater_bits(2u, whitewater_id(p.bits), radius / rules.limit);
  airVolume[i] = total;
  airVolume[j] = 0.0;
  whitewater[j].life = 0.0;
}
