/*
 * Lets the stream into the scene: a round jet that leaves an unseen jug to the upper left, already on its way to the glass.
 * In one step it moves on by velocity * dt, and a disc of that thickness is filled with exactly as many particles as belong in it.
 */
struct Jet {
  /// Middle of the opening, in metres from the corner of the grid.
  center: vec3f,
  radius: f32,
  velocity: vec3f,
  /// Particles to add in this step, and how many came before. The second continues the random sequence.
  count: u32,
  before: u32,
  /// Width of the stream over its depth.
  flatness: f32,
  /// Seconds since the first water left the jug, and since the last (ribbon.wgsl).
  first: f32,
  last: f32,
}

@group(0) @binding(1) var<uniform> jet: Jet;
@group(0) @binding(2) var<storage, read_write> particles: array<Particle>;
@group(0) @binding(3) var<storage, read_write> motions: array<Motion>;
@group(0) @binding(4) var<storage, read_write> freeSlots: FreeSlots;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= jet.count) {
    return;
  }
  let top = atomicSub(&freeSlots.count, 1) - 1;
  if (top < 0) {
    atomicAdd(&freeSlots.count, 1);
    return;
  }
  let slot = freeSlots.slots[top];

  // Fills the disc evenly, see tap.wgsl.
  let n = jet.before + id.x;
  let u = f32((n * 3518319155u) >> 8u) / 16777216.0;
  let v = f32((n * 2882110345u) >> 8u) / 16777216.0;
  let w = f32((n * 2360945575u) >> 8u) / 16777216.0;
  let along = normalize(jet.velocity);
  let across = normalize(cross(along, vec3f(0, 1, 0)));
  let angle = 6.2831853 * v;
  let place =
    jet.radius
      * sqrt(u)
      * (cos(angle) * sqrt(jet.flatness) * across + sin(angle) / sqrt(jet.flatness) * cross(along, across));

  particles[slot] = Particle(jet.center + place + jet.velocity * w * params.dt, hash3(i32(n), 5, 9) & ~HEAVY);
  motions[slot] = Motion(jet.velocity, 0.0, vec2f(0), vec2f(0), 0.0, 0.0, vec2f(0));
}

/// Put all slots on the free stack: the glass starts empty.
@compute @workgroup_size(256)
fn empty_glass(@builtin(global_invocation_id) id: vec3u) {
  let i = list_index(id);
  if (i >= params.maxParticles) {
    return;
  }
  particles[i].position = vec3f(-1);
  freeSlots.slots[i] = i;
  if (i == 0u) {
    atomicStore(&freeSlots.count, i32(params.maxParticles));
  }
}
