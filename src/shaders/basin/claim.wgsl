/*
 * First half of packing the bubbles in the foam of the basin: note where each one is, so that others find it.
 *
 * When:   after the foam has moved, before each run of packing.wgsl.
 * Input:  whitewater.
 * Output: pits, one entry per particle. pitSpots, a flat map with cells of 2 mm that holds the largest bubble in each.
 */

@group(0) @binding(1) var<storage, read> whitewater: array<Whitewater>;
/// xyz: position in metres. w: present radius, 0 without a bubble.
@group(0) @binding(2) var<storage, read_write> pits: array<vec4f>;
/// Radius in the upper 14 bits, index of the particle in the lower 18. 0 if empty.
@group(0) @binding(3) var<storage, read_write> pitSpots: array<atomic<u32>>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) invocation: vec3u) {
  let index = list_index(invocation);
  if (index >= arrayLength(&whitewater)) {
    return;
  }
  let particle = whitewater[index];
  var radius = 0.0;
  if (particle.life > 0.0 && (particle.bits & 3u) == 1u) {
    radius = pit_radius(particle.bits);
  }
  pits[index] = vec4f(particle.position, radius);
  if (radius > 0.0) {
    let side = params.foamMapSize * spots_per_cell();
    let cell = min(vec2u(max(particle.position.xy, vec2f(0)) / params.foamMapCell * f32(spots_per_cell())), side - 1u);
    atomicMax(&pitSpots[cell.y * side.x + cell.x], (u32(radius / max_cap() * 16383.0) << 18u) | index);
  }
}
