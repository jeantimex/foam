/*
 * What bubbles do, in every scene: how water traps air, how bubbles rise, when two become one, and how they make room for each other.
 *
 * The scenes share this code and differ in their numbers. Each has a file that fills BubbleRules in: basin/basinrules.wgsl and
 * glass/glassrules.wgsl. Needs common.wgsl.
 */

struct BubbleRules {
  /// How much faster than the water ahead a stream must be to drag air in, and for the most of it, in m/s.
  plunge: vec2f,
  /// Fill level of the water ahead, likewise: nothing is trapped in thin air.
  ahead: vec2f,
  /// Share of a plunge that still traps air in shallow water.
  shallow: f32,
  /// Tumbling in 1/s at which air starts to get in, and at which the most does. Then the same for the speed in m/s.
  tumbling: vec2f,
  tumblingSpeed: vec2f,
  /// Air from tumbling, compared with a hard plunge, and the share of it in shallow water.
  tumblingShare: f32,
  tumblingShallow: f32,
  /// Speed at which the smallest bubbles rise, what the largest add to it, and the most, in m/s.
  rise: f32,
  riseOfLarge: f32,
  fastest: f32,
  /// Two bubbles meet when they are this many times closer than the sum of their radii.
  reach: f32,
  /// Chance per second that two that meet become one, and what each m/s adds at which they close in.
  joins: f32,
  joinsClosing: f32,
  /// Bubbles that part faster than this, in m/s, stay two.
  parting: f32,
  /// Largest radius that a merger may have, in metres.
  limit: f32,
}

/// How much air water traps, from 0 to 1. `slower`: how much slower the water ahead is. `ahead`: its fill level. `deep`: 0 in shallow
/// water, 1 in deep. `tumbling`: how fast it spins or is squeezed. `tumbleRate`: a setting.
fn air_trapped(
  rules: BubbleRules,
  slower: f32,
  ahead: f32,
  deep: f32,
  tumbling: f32,
  speed: f32,
  tumbleRate: f32,
) -> f32 {
  let plunges =
    smooth_ramp(rules.plunge.x, rules.plunge.y, slower)
      * smooth_ramp(rules.ahead.x, rules.ahead.y, ahead)
      * mix(rules.shallow, 1.0, deep);
  let tumbles =
    smooth_ramp(rules.tumbling.x, rules.tumbling.y, tumbling) * smooth_ramp(
      rules.tumblingSpeed.x,
      rules.tumblingSpeed.y,
      speed,
    );
  return max(plunges, tumbleRate * rules.tumblingShare * tumbles * mix(rules.tumblingShallow, 1.0, deep));
}

/// The same for waves that the pointer makes. They can run ahead of it and break against slower water, 20 to 40 cm away. Convergence is
/// measured over the distance between the samples, so that the grid does not set the threshold.
fn air_stirred(offset: vec3f, slower: f32, sampled: f32, ahead: f32, tumbling: f32, speed: f32) -> f32 {
  let reach = 1.0 - smoothstep(0.2 * 0.2, 0.4 * 0.4, dot(offset, offset));
  let convergence = smoothstep(2.0, 8.0, slower / sampled) * smoothstep(0.32, 0.72, ahead);
  let breaking = smoothstep(0.20, 0.65, speed) * smoothstep(5.0, 22.0, tumbling);
  return reach * convergence * breaking;
}

/// Speed of a bubble through still water, in m/s. `size` is its radius compared with a large one.
fn rise_speed(rules: BubbleRules, size: f32) -> f32 {
  return min(rules.rise + rules.riseOfLarge * size, rules.fastest);
}

/// The bucket in which a bubble looks for a partner. The grid shifts with every `round`, and one bucket only ever joins two bubbles, so
/// one thread owns both. Pairs that are missed in one round are found in another.
fn meeting_bucket(position: vec3f, cell: f32, round: u32, buckets: u32) -> u32 {
  let shift = vec3f(hash1(3u * round), hash1(3u * round + 1u), hash1(3u * round + 2u));
  let place = vec3i(floor(position / cell + shift));
  return hash3(place.x, place.y, place.z) % buckets;
}

/// Chance per second that two bubbles under water become one. 0 if they do not touch, move apart, or would grow too large.
/// `offset` leads from the first to the second, `approach` is the velocity of the first relative to the second.
fn joining_rate(rules: BubbleRules, offset: vec3f, approach: vec3f, radii: vec2f) -> f32 {
  let apart = length(offset);
  let gas = radii * radii * radii;
  let closing = dot(approach, offset) / max(apart, 1e-6);
  if
    (apart > (radii.x + radii.y) * rules.reach
      || gas.x + gas.y > rules.limit * rules.limit * rules.limit
      || closing < rules.parting)
  {
    return 0.0;
  }
  return rules.joins + rules.joinsClosing * max(closing, 0.0);
}

/// Radius of a bubble that holds the gas of two.
fn joined_radius(radii: vec2f) -> f32 {
  return pow(dot(radii * radii, radii), 1.0 / 3.0);
}

/// How far a bubble moves aside for one that it overlaps, as a share of the overlap. A large one hardly moves, and small ones give way.
fn yielding(radius: f32, other: f32) -> f32 {
  let mass = radius * radius * radius;
  let otherMass = other * other * other;
  return otherMass / (mass + otherMass);
}
