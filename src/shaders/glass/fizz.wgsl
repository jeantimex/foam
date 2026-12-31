/*
 * The tiny bubbles in the glass: born where the stream drags air under, carried along by the water, and rising by themselves.
 *
 * A slot whose bubble is gone looks at one random particle of the water in every step. If that one is plunging, a new
 * bubble is born behind it. So many slots look at so many places that no list of the plunging particles is needed, and
 * the number of births follows the share of the water that is churned up.
 *
 * When:   every step, after the liquid particles have moved. One bubble per invocation.
 */

@group(0) @binding(1) var<storage, read> particles: array<Particle>;
@group(0) @binding(2) var<storage, read> motions: array<Motion>;
@group(0) @binding(3) var<storage, read> fillLevels: array<f32>;
/// Read through gather.wgsl.
@group(0) @binding(4) var<storage, read> gridVelocity: array<vec4f>;
/// Read through solid.wgsl.
@group(0) @binding(5) var<storage, read> solidDistance: array<f32>;
@group(0) @binding(6) var<storage, read_write> fizz: array<Fizz>;
@group(0) @binding(7) var<uniform> fizzSettings: FizzSettings;
/// Room that neighbours leave (fizzpack.wgsl). Only kept up to date if foam is on.
@group(0) @binding(8) var<storage, read> fizzRoom: array<vec4f>;

/// Radius in metres: most are near the lower end. A tenth of that in life, so 0.17 to 0.42 mm.
const SMALLEST = 0.0017;
const LARGEST = 0.0042;
/// Life that a bubble in foam uses up per second.
const HELD_AGEING = 0.05;
/// The water's surface, as a fill level.
const SURFACE = 0.5;

fn fill_at(position: vec3f) -> f32 {
  let spot = grid_spot(position * params.invDx - 0.5);
  let strides = cell_strides();
  let columns = vec4u(spot.index) + vec4u(0u, strides.x, strides.y, strides.x + strides.y);
  let above = columns + 1u;
  return
    trilinear(
      vec4f(fillLevels[columns.x], fillLevels[columns.y], fillLevels[columns.z], fillLevels[columns.w]),
      vec4f(fillLevels[above.x], fillLevels[above.y], fillLevels[above.z], fillLevels[above.w]),
      spot.fraction,
    );
}

fn random_radius(seed: u32) -> f32 {
  let u = hash1(seed);
  return fizzSettings.size * mix(SMALLEST, LARGEST, u * u * u);
}

/// Try to find a place for a new bubble.
fn birth(slot: u32) -> Fizz {
  let none = Fizz(vec3f(-1), 0.0, vec3f(0), 0.0);
  let seed = hash3(i32(slot), i32(params.stepIndex), 41);

  if (hash1(seed) > fizzSettings.births) {
    return none;
  }
  let i = min(u32(hash1(seed + 5u) * f32(fizzSettings.water)), params.maxParticles - 1u);
  let position = particles[i].position;
  let size = vec3f(params.gridSize) * params.dx;
  if (any(position < vec3f(5.0 * params.dx)) || any(position > size - 5.0 * params.dx)) {
    return none;
  }
  // Near the surface, moving, and faster than the water ahead. Or tumbling strongly.
  let motion = motions[i];
  let speed = length(motion.velocity);
  let here = fillLevels[cell_index(vec3u(position * params.invDx))];
  if (speed < 0.35 || here > 0.97) {
    return none;
  }
  let way = motion.velocity / speed;
  let slower = speed - dot(sample_velocity(position + way * 2.5 * params.dx, motion.velocity), way);
  let spin = length(vec3f(motion.vxDyz.x - motion.vyDxy.x, motion.vxDyz.y - motion.vzDx, motion.vyDz - motion.vzDyz.x));
  let rules = bubble_rules();
  let eased = slower / fizzSettings.threshold;
  var churn = air_trapped(rules, eased, 1.0, 1.0, spin, speed, fizzSettings.tumbling);
  if (params.push.w > 0.001) {
    let offset = position - params.pointer.xyz;
    churn = max(churn, fizzSettings.stirring * air_stirred(offset, slower, 2.5 * params.dx, 1.0, spin, speed));
  }
  if (hash1(seed + 6u) > churn) {
    return none;
  }
  let shift = vec3f(hash1(seed + 7u), hash1(seed + 8u), hash1(seed + 9u)) - 0.5;
  let below = position + (way * (0.6 + 2.4 * hash1(seed + 10u)) + shift * 1.6) * params.dx;
  if (fill_at(below) < 0.8 || sample_solid(below) < 0.4 * params.dx) {
    return none;
  }
  return Fizz(below, random_radius(seed + 4u), motion.velocity, 1.0);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let slot = list_index(id);
  if (slot >= arrayLength(&fizz)) {
    return;
  }
  var bubble = fizz[slot];
  if (bubble.radius <= 0.0) {
    fizz[slot] = birth(slot);
    return;
  }
  let seed = hash3(i32(slot), i32(params.stepIndex), 67);
  let dt = params.dt;
  let fill = fill_at(bubble.position);
  let water = sample_velocity(bubble.position, vec3f(0, 0, -0.5));
  let relative = bubble.radius / LARGEST;

  // The drag of a small bubble is so strong that it follows the water at once. It rises at a speed that grows with its size, and
  // wobbles a little.
  let wander =
    fizzSettings.spread
      * (vec3f(hash1(seed), hash1(seed + 1u), hash1(seed + 2u)) - 0.5)
      * mix(0.02, 0.12, smoothstep(0.05, 0.4, length(water)));
  let rise = fizzSettings.rise * rise_speed(bubble_rules(), relative);
  var goal = water + wander + vec3f(0, 0, rise);
  if (fill < SURFACE) {
    // Out of the water: it floats on it, so it sinks back at once.
    goal = vec3f(water.xy, min(water.z, 0.0) - 0.35);
  }
  // Pockets deep in the water are not the surface.
  let foams =
    fizzSettings.holds > 0.0 && fill < 0.86 && fill_at(bubble.position + vec3f(0, 0, 2.5 * params.dx)) < SURFACE;
  if (foams) {
    // Foam comes to rest at the surface. At full speed up and down, bubbles would be driven into each other.
    let level = clamp((fill - SURFACE) / 0.36, -1.0, 1.0);
    goal.z = water.z + level * select(0.2, rise, level > 0.0);
  }
  // In foam its neighbours hold it.
  let room = fizzRoom[slot];
  let held = select(0.0, smoothstep(0.0, 3.0, room.w), foams);
  goal = vec3f(goal.xy * (1.0 - 0.5 * held), goal.z);
  bubble.velocity = mix(goal, bubble.velocity, exp(-dt * 60.0));

  // At the surface a bubble lasts for a moment, and longer where the water is quiet.
  if (fill < 0.86) {
    let alone = mix(0.3, 0.9, smoothstep(0.15, 0.9, length(water)));
    let ageing = select(alone, HELD_AGEING, foams);
    bubble.life -= dt * ageing * (0.4 + 1.2 * hash1(slot)) / fizzSettings.life;
  }
  if (bubble.life <= 0.0 || (fill < 0.08 && held < 0.3)) {
    fizz[slot].radius = 0.0;
    return;
  }

  var position = bubble.position + bubble.velocity * dt;
  if (foams) {
    let way = 0.5 * room.xyz;
    position += way * min(1.0, 0.3 * bubble.radius / max(length(way), 1e-7));
  }
  // Bubbles touch the glass, and slide up along it.
  let gap = sample_solid(position) - bubble.radius;
  if (gap < 0.0) {
    let normal = solid_normal(position);
    position -= normal * gap;
    bubble.velocity -= normal * min(dot(bubble.velocity, normal), 0.0);
  }
  bubble.position = position;
  fizz[slot] = bubble;
}
