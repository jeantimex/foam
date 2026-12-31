/*
 * The tap: lets a round jet of water into the scene, and empties the tank for a restart.
 *
 * In one step the jet moves on by speed * dt. A disc of that thickness is filled with new particles, exactly as many as
 * belong into its volume. So the tap delivers a known number of litres per second, and nothing else makes water.
 */

/// What the tap does in this step. Filled by tank.ts.
struct Tap {
  /// Middle of the opening, in metres from the corner of the grid.
  center: vec3f,
  /// Radius of the opening in metres.
  radius: f32,
  /// Speed of the water that leaves it, m/s.
  speed: f32,
  /// Particles to add in this step.
  count: u32,
  /// Particles added before. Continues the random sequence.
  before: u32,
}

@group(0) @binding(1) var<uniform> tap: Tap;
/// New particles are written here.
@group(0) @binding(2) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(3) var<storage, read_write> motions: array<Motion>;
/// Slots for new particles are taken from here.
@group(0) @binding(4) var<storage, read_write> freeSlots: FreeSlots;

/// Add one particle.
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= tap.count) {
    return;
  }
  // Take a slot from the stack. If it is empty, undo that and stop.
  let top = atomicSub(&freeSlots.count, 1) - 1;
  if (top < 0) {
    atomicAdd(&freeSlots.count, 1);
    return;
  }
  let slot = freeSlots.slots[top];

  // A sequence that fills the disc evenly, without the clumps and holes of independent random numbers. Its steps are
  // powers of the plastic number, here in 32-bit fixed point so that they stay exact.
  let n = tap.before + id.x;
  let u = f32((n * 3518319155u) >> 8u) / 16777216.0;
  let v = f32((n * 2882110345u) >> 8u) / 16777216.0;
  let w = f32((n * 2360945575u) >> 8u) / 16777216.0;
  let angle = 6.2831853 * v;
  let place = vec3f(tap.radius * sqrt(u) * vec2f(cos(angle), sin(angle)), -w * tap.speed * params.dt);

  particles[slot] = Particle(tap.center + place, hash3(i32(n), 5, 9) & ~HEAVY);
  motions[slot] = Motion(vec3f(0, 0, -tap.speed), 0.0, vec2f(0), vec2f(0), 0.0, 0.0, vec2f(0));
}

/// Seed the faucet pool and put all remaining slots on the free stack.
@compute @workgroup_size(256)
fn empty_tank(@builtin(global_invocation_id) id: vec3u) {
  let i = list_index(id);
  if (i >= params.maxParticles) {
    return;
  }
  // Fill a shallow pool on a half-cell lattice for the direct faucet.
  var filled = 0u;
  if (params.outlet.w > 0.0) {
    let spacing = 0.5 * params.dx;
    let side = u32(1.05 / spacing);
    filled = side * side * u32(0.098 / spacing);
    if (i < filled) {
      let cell = vec3u(i % side, (i / side) % side, i / (side * side));
      let offset = (vec3f(cell) + 0.5 - vec3f(vec2f(f32(side) * 0.5), 0.0)) * spacing;
      particles[i] = Particle(vec3f(3.0163, 1.08, 0.1443) + offset, hash3(i32(i), 9, 3) & ~HEAVY);
      motions[i] = Motion();
    }
  }
  if (i >= filled) {
    particles[i].position = vec3f(-1);
    freeSlots.slots[i - filled] = i;
  }
  if (i == 0u) {
    atomicStore(&freeSlots.count, i32(params.maxParticles - filled));
  }
}
