/*
 * Grid to particles for the basin: every particle picks up its new velocity from the grid and moves. Does what g2p.wgsl
 * does for the sea. Two methods can be chosen:
 *
 * APIC, the same as in the sea: a particle takes the velocity of the grid and how it changes around it. p2g.wgsl hands
 * both back to the grid, so eddies survive although every particle holds an average of its neighbours.
 *
 * FLIP: a particle adds only the change of the grid velocity to the velocity it has already. That keeps the smallest
 * ripples alive, but also noise, so a small share of the grid velocity itself (PIC) is mixed in.
 *
 * Runs after project.wgsl. It also keeps particles out of the steel and removes those that have left the scene.
 */

/// Input and output.
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
/// Final velocities on the cell faces, m/s, with validity bits in w (project.wgsl).
@group(0) @binding(2) var<storage, read> gridVelocity: array<vec4f>;
/// Velocities before gravity and pressure (gravity.wgsl).
@group(0) @binding(3) var<storage, read> velocityBefore: array<vec4f>;
/// Signed distance to the steel, metres.
@group(0) @binding(4) var<storage, read> solidDistance: array<f32>;
/// w: open fraction of a cell's volume.
@group(0) @binding(5) var<storage, read> openFractions: array<vec4f>;
/// Particles in each cell, as counted at the start of the step.
@group(0) @binding(6) var<storage, read> cellCounts: array<u32>;
/// Slots of removed particles go back here.
@group(0) @binding(7) var<storage, read_write> freeSlots: FreeSlots;
/// Input and output.
@group(0) @binding(8) var<storage, read_write> motions: array<Motion>;

/// Friction of fast water on steel, per metre of way. The thin turbulent layer that causes it is much smaller than a
/// cell. It grows with the speed above CALM_SPEED (m/s): it tames a jet, but lets the last water run off the chute.
const CALM_SPEED = 0.9;

/// No surface is the same everywhere. On spots of this size in metres that hold water better, drops slower than
/// CLING_SPEED (m/s) stay. CLING_SHARE: share of the surface that does so.
const CLING_SPOT = 0.035;
const CLING_SPEED = 0.08;
const CLING_SHARE = 0.12;

/// Grip of the floor on a puddle. A drop on a real floor stops at some point, because its rim clings to the ground. So
/// water there loses this much speed per second (m/s²), whatever its speed, and a share of the rest.
const FLOOR_GRIP = 0.8;
const FLOOR_DRAG = 2.0;
/// Below this speed in m/s, water on the floor stays where it is, once it has spread to a layer of so many particles per
/// cell. A higher heap still flows apart.
const FLOOR_HOLD = 0.06;
const FLOOR_LAYER = 4.0;
/// Height in cells up to which water feels the floor.
const FLOOR_REACH = 1.2;

/// Particles in one open cell beyond which some move to emptier water nearby.
const JAM = 18.0;
/// Farthest way without looking for steel, in cells.
const LONGEST_MOVE = 0.8;

/// Sums over the faces around a particle, for one velocity component. Each holds a weighted sum and its weights.
struct Around {
  /// Velocities that are final after the pressure solve.
  solved: vec2f,
  /// Velocities that particles have only touched.
  touched: vec2f,
  /// How much the step has changed the velocity. Faces that held no water before are left out.
  changed: vec2f,
}

fn add(a: Around, b: Around) -> Around {
  return Around(a.solved + b.solved, a.touched + b.touched, a.changed + b.changed);
}

/// x: velocity, or 1e9 if no face knows it; y: its change in this step.
fn result_of(sums: Around) -> vec2f {
  let best = select(sums.touched, sums.solved, sums.solved.y > 0.0);
  return vec2f(select(1e9, best.x / best.y, best.y > 0.0), sums.changed.x / max(sums.changed.y, 1e-3));
}

/// One velocity component around a particle, xy: from the open faces only; zw: from all faces. Each pair is as in
/// result_of().
///
/// Faces inside the steel have velocity zero. That is right for the flow through the steel, but not for the flow
/// along it: a thin layer of water on the chute would take part of that zero and stick to the slope.
fn velocity_around(position: vec3f, axis: u32) -> vec4f {
  var shift = vec3f(0.5);
  shift[axis] = 0.0;
  let spot = grid_spot(position * params.invDx - shift);
  let strides = cell_strides();
  var openFaces: Around;
  var closedFaces: Around;
  for (var i = 0u; i < 8u; i++) {
    let offset = vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u);
    let index = spot.index + dot(offset, strides);
    let before = velocityBefore[index];
    let after = gridVelocity[index];
    let share = mix(1.0 - spot.fraction, spot.fraction, vec3f(offset));
    // The small extra weight gives an answer even where the only good face is at the far end.
    let weight = share.x * share.y * share.z + 1e-3;
    let bits = u32(after.w);
    let isSolved = (bits & (8u << axis)) != 0u;
    let isTouched = !isSolved && (bits & (1u << axis)) != 0u;
    let wasTouched = (u32(before.w) & (1u << axis)) != 0u;
    let velocity = weight * vec2f(after[axis], 1);
    let sums =
      Around(
        select(vec2f(0), velocity, isSolved),
        select(vec2f(0), velocity, isTouched),
        select(vec2f(0), weight * vec2f(after[axis] - before[axis], 1), wasTouched),
      );
    if (openFractions[index][axis] == 0.0) {
      closedFaces = add(closedFaces, sums);
    } else {
      openFaces = add(openFaces, sums);
    }
  }
  return vec4f(result_of(openFaces), result_of(add(openFaces, closedFaces)));
}

/// How one velocity component changes around a particle, in 1/s along each axis. Faces that hold no final velocity and
/// those inside the steel take the mean of the others, so neither air nor a wall looks like a sudden stop.
fn gradient_around(position: vec3f, axis: u32) -> vec3f {
  var shift = vec3f(0.5);
  shift[axis] = 0.0;
  let spot = grid_spot(position * params.invDx - shift);
  let strides = cell_strides();
  var values: array<f32, 8>;
  var known: array<bool, 8>;
  var sum = 0.0;
  var count = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let index = spot.index + dot(vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u), strides);
    let face = gridVelocity[index];
    values[i] = face[axis];
    known[i] = (u32(face.w) & (8u << axis)) != 0u && openFractions[index][axis] > 0.0;
    sum += select(0.0, values[i], known[i]);
    count += select(0.0, 1.0, known[i]);
  }
  let mean = sum / max(count, 1.0);
  var gradient = vec3f(0);
  for (var i = 0u; i < 8u; i++) {
    let offset = vec3f(vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u));
    let share = mix(1.0 - spot.fraction, spot.fraction, offset);
    let value = select(mean, values[i], known[i]);
    gradient += value * (2.0 * offset - 1.0) * share.yzx * share.zxy;
  }
  return gradient * params.invDx;
}

/// How well the steel holds water at a point, 0 to 1: smooth random spots.
fn cling_at(position: vec3f) -> f32 {
  let place = position / CLING_SPOT;
  let base = floor(place);
  let fraction = place - base;
  let blend = fraction * fraction * (3.0 - 2.0 * fraction);
  var sum = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let offset = vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u);
    let corner = vec3u(base) + offset;
    let share = mix(1.0 - blend, blend, vec3f(offset));
    sum += share.x * share.y * share.z * hash1(corner.x + corner.y * 193u + corner.z * 37199u);
  }
  return smooth_ramp(0.25, 0.75, sum);
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = list_index(id);
  if (i >= params.maxParticles) {
    return;
  }
  var particle = particles[i];
  var position = particle.position;
  if (position.x <= 0.0) {
    return;
  }

  let cellIndex = cell_index(vec3u(position * params.invDx));
  let crowd = f32(particle_count(cellCounts[cellIndex]));

  // ---- New velocity ----

  let alongX = velocity_around(position, 0u);
  let alongY = velocity_around(position, 1u);
  let alongZ = velocity_around(position, 2u);
  var gridVelocityHere = vec3f(alongX.x, alongY.x, alongZ.x);
  var change = vec3f(alongX.y, alongY.y, alongZ.y);
  let unknown = gridVelocityHere > vec3f(1e8);
  let clearance = sample_solid(position);
  let nearWall = !any(unknown) && clearance < 1.8 * params.dx;
  var normal = vec3f(0);
  // Close to the steel, take the part that points towards it or away from it from all faces.
  if (nearWall) {
    normal = solid_normal(position);
    gridVelocityHere += normal * dot(vec3f(alongX.z, alongY.z, alongZ.z) - gridVelocityHere, normal);
    change += normal * dot(vec3f(alongX.w, alongY.w, alongZ.w) - change, normal);
  }
  let kept = motions[i].velocity + change;
  // Where the grid knows nothing (1e9), the particle is on its own.
  let damping = waterControls.flipDamping;
  let gridShare = select(min(damping * params.dt, 1.0), 1.0, damping < 0.0);
  var velocity = select(mix(kept, gridVelocityHere, gridShare), kept, unknown);
  var gradient = mat3x3f();
  if (params.apic > 0.0 && !any(unknown)) {
    gradient = mat3x3f(gradient_around(position, 0u), gradient_around(position, 1u), gradient_around(position, 2u));
  }

  let onFloor = position.z + TANK_ORIGIN.z < GROUND + FLOOR_REACH * params.dx;
  // The steel holds back a thin layer: one with no water above it, seen from the wall.
  var isFilm = false;
  if (nearWall) {
    velocity /= 1.0 + waterControls.wallDrag * max(length(velocity) - CALM_SPEED, 0.0) * params.dt;
    let above = position + normal * 1.6 * params.dx;
    let isThin = particle_count(cellCounts[cell_index(vec3u(above * params.invDx))]) == 0u;
    // Static contact must also stop the normal bounce and APIC shear.
    // Recheck the incoming grid velocity each step so a stream can lift the drop.
    let contact = onFloor || (isThin && clearance < 0.55 * params.dx && normal.z > 0.8);
    if (contact && crowd <= PARTICLES_PER_CELL && clearance >= 0.0) {
      let lift = dot(velocity, normal);
      let slide = length(velocity - normal * lift);
      let hold = select(CLING_SPEED, FLOOR_HOLD, onFloor);
      if (slide < hold && lift < hold && lift > -0.16) {
        motions[i] = Motion();
        return;
      }
    }
    if (isThin) {
      isFilm = true;
      let thinness = 1.0 - smooth_ramp(2.0, 7.0, crowd);
      velocity *= exp(-waterControls.filmDrag * thinness * params.dt);
      if (cling_at(position) > 1.0 - CLING_SHARE && length(velocity) < CLING_SPEED * thinness) {
        velocity = vec3f(0);
      }
    }
  }

  // The floor holds puddles.
  if (onFloor) {
    let sliding = length(velocity.xy);
    let slower = max(sliding - FLOOR_GRIP * params.dt, 0.0) * exp(-FLOOR_DRAG * params.dt);
    // Water on top of other water has nothing to hold on to.
    let isOnTop = particle_count(cellCounts[cellIndex - 1u]) > 0u;
    let moves = slower > FLOOR_HOLD || crowd > FLOOR_LAYER || isOnTop;
    velocity = vec3f(velocity.xy * select(0.0, slower / max(sliding, 1e-5), moves), velocity.z);
  }

  // Nothing in this scene gets faster than 7 m/s by itself.
  let speed = length(velocity);
  velocity *= min(1.0, 7.0 / max(speed, 1e-3));

  // ---- Move ----

  // Water moves with the grid, so that it stays as dense as the pressure solve has made it. In short pieces, or a fast
  // drop would pass through a wall.
  var way = select(gridVelocityHere, velocity, unknown);
  // At a sharp edge the two can differ wildly.
  if (length(way - velocity) > 1.0 + 0.5 * speed) {
    way = velocity;
  }
  if (onFloor) {
    way = vec3f(velocity.xy, way.z);
  } else if (isFilm) {
    way = velocity;
  }
  let pieces = clamp(ceil(length(way) * params.dt * params.invDx / LONGEST_MOVE), 1.0, 8.0);
  var depth = 0.0;
  for (var n = 0.0; n < pieces; n += 1.0) {
    position += way * params.dt / pieces;
    // Distance to the steel with a margin of 0.12 cells.
    let distance = sample_solid(position) - 0.12 * params.dx;
    if (distance < 0.0) {
      // Push it out, and take away the part of the velocity that points inwards. Water slides along steel freely.
      let normal = solid_normal(position);
      position += normal * min(-distance, 1.5 * params.dx);
      velocity -= normal * min(dot(velocity, normal), 0.0);
      way -= normal * min(dot(way, normal), 0.0);
      depth = min(depth, distance);
    }
  }

  // Close to a wall, particles pile up in cells that are partly closed. If this one holds more than its open volume
  // should, some of them, chosen at random, are moved a little away.
  let random = hash1(particle.id ^ (params.stepIndex * 7919u));
  // In slow water, only clear crowding counts. Small differences are chance, and evening them out in every step would
  // keep the basin trembling for ever.
  let unrest = smooth_ramp(0.05, 0.4, speed);
  let capacity = PARTICLES_PER_CELL * (0.15 + openFractions[cellIndex].w);
  if (crowd > capacity * mix(1.9, 1.15, unrest) && random < 0.8 * (crowd - capacity) / crowd) {
    if (sample_solid(position) < 2.0 * params.dx) {
      position += solid_normal(position) * params.dx * (0.4 + 0.6 * hash1(particle.id));
    }
  }

  // The pressure solver does not loosen crowds at the water surface. They gather in corners, where the flow ends. Some
  // of these particles, again by chance, move to a cell close by, at the same height or below, that is not full.
  if (crowd > JAM && random < 0.5 * (crowd - JAM) / crowd) {
    let seed = particle.id + params.stepIndex * 7919u;
    let there =
      position + params.dx * vec3f(
        8.0 * hash1(seed) - 4.0,
        8.0 * hash1(seed ^ 0x5bd1u) - 4.0,
        -4.0 * hash1(seed ^ 0x9e37u),
      );
    let count = particle_count(cellCounts[cell_index(vec3u(max(there, vec3f(0)) * params.invDx))]);
    if (count > 0u && f32(count) < 1.3 * PARTICLES_PER_CELL && sample_solid(there) > 0.5 * params.dx) {
      position = there;
    }
  }

  // ---- Remove ----

  // Water that misses the basin stays on the floor. Only what leaves the grid is gone.
  let top = vec3f(params.gridSize) * params.dx - 1.6 * params.dx;
  var remove = any(position < vec3f(1.05 * params.dx)) || any(position > top);
  remove = remove || position.z + TANK_ORIGIN.z < GROUND - 0.5 * params.dx || depth < -1.6 * params.dx;
  if (remove) {
    position = vec3f(-1);
    let slot = atomicAdd(&freeSlots.count, 1);
    freeSlots.slots[slot] = i;
  }

  particle.position = position;
  particles[i] = particle;
  motions[i] =
    Motion(velocity, gradient[0].x, gradient[0].yz, gradient[1].xy, gradient[1].z, gradient[2].x, gradient[2].yz);
}
