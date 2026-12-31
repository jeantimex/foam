/*
 * Where the water of the basin traps air. Everything after that, from rising bubbles to dying foam, is the same as in the
 * sea (shaders/whitewater).
 *
 * Most air gets in where a stream plunges into the pool: around it the surface is dragged down and folds over. A little
 * is trapped wherever water tumbles, by the same rule as in the sea (emit.wgsl).
 *
 * When:   every step, after the liquid particles have moved. One liquid particle per invocation.
 * Input:  particles, motions, fillLevels, gridVelocity. Output: new entries in whitewater, a pool that is used in a circle.
 */

/// All liquid particles.
@group(0) @binding(1) var<storage, read> particles: array<Particle>;
@group(0) @binding(2) var<storage, read> motions: array<Motion>;
/// Smoothed share of each cell that is filled with water.
@group(0) @binding(3) var<storage, read> fillLevels: array<f32>;
/// Read through gather.wgsl.
@group(0) @binding(4) var<storage, read> gridVelocity: array<vec4f>;
/// The pool of foam and bubbles.
@group(0) @binding(5) var<storage, read_write> whitewater: array<Whitewater>;
/// Number of slots handed out so far.
@group(0) @binding(6) var<storage, read_write> whitewaterHead: atomic<u32>;
@group(0) @binding(8) var<storage, read_write> airVolume: array<f32>;

/// Births per second and litre of water in a hard plunge, with a pool of 1.4 million. In a larger pool each particle
/// stands for less foam.
const BIRTH_RATE = 170000.0;
/// Share of that for water that only tumbles.
const TUMBLING_SHARE = 0.03;
/// How much faster than the water ahead a stream must be to drag air in, and for the most of it, in m/s.
const PLUNGE = vec2f(0.45, 1.7);
/// Tumbling in 1/s at which air starts to get in, and at which the most does.
const TUMBLING = vec2f(38.0, 120.0);
/// Speed of the water in m/s, likewise. Slow water folds without trapping anything.
const SPEED = vec2f(0.5, 1.6);
/// Mean and longest life of foam, in seconds at a foam lifetime of 1. A bubble does not grow old: at any time it is as likely
/// to burst as at any other.
const MEAN_LIFE = 2.2;
const LONGEST_LIFE = 8.0;

/// Fill level around a point, between the cells.
fn fill_at(position: vec3f) -> f32 {
  let spot = grid_spot(position * params.invDx - 0.5);
  let strides = cell_strides();
  let columns = vec4u(spot.index) + vec4u(0u, strides.x, strides.y, strides.x + strides.y);
  let low = vec4f(fillLevels[columns.x], fillLevels[columns.y], fillLevels[columns.z], fillLevels[columns.w]);
  let high =
    vec4f(
      fillLevels[columns.x + 1u],
      fillLevels[columns.y + 1u],
      fillLevels[columns.z + 1u],
      fillLevels[columns.w + 1u],
    );
  return trilinear(low, high, spot.fraction);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = list_index(id);
  if (i >= params.maxParticles || particles[i].position.x <= 0.0) {
    return;
  }
  let position = particles[i].position;
  let size = vec3f(params.gridSize) * params.dx;
  if (any(position < vec3f(4.0 * params.dx)) || any(position > size - 4.0 * params.dx)) {
    return;
  }

  // Only near the surface, but not from single drops, which have no water to trap air in.
  let cell = cell_index(vec3u(position * params.invDx));
  let strides = cell_strides();
  let above = fillLevels[cell + 2u];
  let aside =
    min(
      min(fillLevels[cell + 2u * strides.x], fillLevels[cell - 2u * strides.x]),
      min(fillLevels[cell + 2u * strides.y], fillLevels[cell - 2u * strides.y]),
    );
  let faucet = params.outlet.w > 0.0;
  // The falling column carries air, but releases it only at the pool.
  if (faucet && position.z > params.jet.w + 1.5 * params.dx) {
    return;
  }
  let impact =
    faucet
      && distance(position.xy, params.jetOrigin.xy) < 1.6 * params.outlet.w
      && abs(position.z - params.jet.w) < 1.5 * params.dx
      && motions[i].velocity.z < -0.32;
  if (!impact && (fillLevels[cell] < 0.35 || min(above, aside) > 0.4)) {
    return;
  }

  // How hard the water is squeezed and how fast it spins, on the scale of 12 mm cells (see emit.wgsl).
  let motion = motions[i];
  let squeeze = min(vec3f(motion.vxDx, motion.vyDxy.y, motion.vzDyz.y), vec3f(0));
  let spin = vec3f(motion.vxDyz.x - motion.vyDxy.x, motion.vxDyz.y - motion.vzDx, motion.vyDz - motion.vzDyz.x);
  let tumbling = max(length(spin), 3.5 * length(squeeze)) * sqrt(params.dx / 0.012);
  let speed = length(motion.velocity);
  let tumbles = smooth_ramp(TUMBLING.x, TUMBLING.y, tumbling) * smooth_ramp(SPEED.x, SPEED.y, speed);

  // Compare with the water ahead.
  let way = motion.velocity / max(speed, 1e-3);
  let ahead = position + way * 2.5 * params.dx;
  let slower = (speed - dot(sample_velocity(ahead, motion.velocity), way)) / controls.impactThreshold;
  // Shallow water, as in the chute, has no room for air to be dragged into.
  let deep = smooth_ramp(0.3, 0.8, fill_at(position + way * 6.0 * params.dx));
  let waterAhead = fill_at(ahead);
  let plunges = smooth_ramp(PLUNGE.x, PLUNGE.y, slower) * smooth_ramp(0.5, 0.8, waterAhead) * mix(0.03, 1.0, deep);
  var trapped = max(plunges, controls.tumbleRate * TUMBLING_SHARE * tumbles * mix(0.3, 1.0, deep));
  if (faucet) {
    // Bubbles carried in the stream are released as the jet enters the pool.
    // A clear jet still entrains air when it slows down hard enough.
    trapped *= mix(0.035, 0.36, params.jet.x);
    if (impact) {
      trapped =
        max(
          trapped,
          (0.025 + 1.2 * params.jet.x) * smoothstep(0.32, 1.5, -motion.velocity.z / controls.impactThreshold),
        );
    }
  }

  // A wave can run ahead of the stirrer and break against slower water.
  // Measure convergence over the sample distance so grid detail doesn't set the threshold.
  if (params.push.w > 0.001) {
    // Waves can break 20–40 cm away, independent of the stirrer's radius.
    let offset = position - params.pointer.xyz;
    let reach = 1.0 - smoothstep(0.2 * 0.2, 0.4 * 0.4, dot(offset, offset));
    let convergence = smoothstep(2.0, 8.0, slower / (2.5 * params.dx)) * smoothstep(0.32, 0.72, waterAhead);
    let breaking = smoothstep(0.20, 0.65, speed) * smoothstep(5.0, 22.0, tumbling);
    trapped = max(trapped, 1.6 * controls.stirFoam * reach * convergence * breaking);
  }

  let litres = params.dx * params.dx * params.dx * 1000.0 / PARTICLES_PER_CELL;
  let expected = controls.airRate * BIRTH_RATE * f32(params.maxWhitewater) / 1.4e6 * trapped * litres * params.dt;
  let random = hash3(i32(i), i32(params.stepIndex), 29);
  // Under the tap air starts as many tiny bubbles. Larger ones only come from mergers (coalesce.wgsl).
  let count = min(u32(expected * select(1.0, TAP_PARCELS, faucet) + hash1(random)), select(8u, 24u, faucet));
  for (var n = 0u; n < count; n++) {
    let seed = random + 97u * (n + 1u);
    let shift = vec3f(hash1(seed), hash1(seed + 1u), hash1(seed + 2u)) - 0.5;
    let life = min(0.1 - MEAN_LIFE * log(max(hash1(seed + 3u), 1e-4)), LONGEST_LIFE);
    // Follow the incoming water into the pool. A shallow sheet on the
    // chute may have no submerged cell; it can still carry surface froth.
    let place = position + shift * params.dx;
    let depth = params.dx * (0.9 + 0.8 * hash1(seed + 4u));
    var below = place + depth * normalize(way - vec3f(0, 0, 1.1));
    if (impact) {
      below = vec3f(place.xy, params.jet.w - depth);
    }
    let submerged = fill_at(below) > 0.65;
    if (faucet && !submerged) {
      continue;
    }
    let slot = atomicAdd(&whitewaterHead, 1u) % arrayLength(&whitewater);
    let u = hash1(seed + 5u);
    // Most are close to the smallest size.
    let radius = select(0.00082 * (0.7 + 0.6 * u), params.jet.y * (0.0007 + 0.0015 * u * u * u), faucet);
    let size = select(0.0, radius / select(0.0024, 0.018, faucet), submerged);
    airVolume[slot] = select(0.0, radius * radius * radius, submerged);
    let bits = whitewater_bits(select(1u, 2u, submerged), hash3(i32(seed), 3, 11), size);
    whitewater[slot] = Whitewater(select(place, below, submerged), life, motion.velocity, bits);
  }
}
