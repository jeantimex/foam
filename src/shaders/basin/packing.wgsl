/*
 * Project overlapping caps apart, then merge mutually selected neighbours.
 * Read neighbouring positions and sizes only from the snapshot in claim.wgsl.
 */

@group(0) @binding(1) var<storage, read_write> whitewater: array<Whitewater>;
@group(0) @binding(2) var<storage, read> pits: array<vec4f>;
@group(0) @binding(3) var<storage, read> pitSpots: array<u32>;
/// Foam per area on the flat map, 1 = one closed layer.
@group(0) @binding(4) var<storage, read> foamLayers: array<f32>;

/// Each cap chooses at most one neighbour. Zero means no contact.
@group(0) @binding(5) var<storage, read_write> partners: array<u32>;

// Check the thinnest side two map cells (12 mm) from the centre.
// A narrow strand can be dense at the centre and have open water on either side.
fn foam_support(cell: vec2u) -> f32 {
  let x = params.foamMapSize.x;
  if (any(cell < vec2u(2)) || any(cell + 2u >= params.foamMapSize)) {
    return 0.0;
  }
  let i = cell.y * x + cell.x;
  let across = min(foamLayers[i - 2u], foamLayers[i + 2u]);
  let along = min(foamLayers[i - 2u * x], foamLayers[i + 2u * x]);
  return smoothstep(0.10, 0.44, min(across, along));
}

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) invocation: vec3u) {
  let index = list_index(invocation);
  if (index >= arrayLength(&whitewater)) {
    return;
  }
  partners[index] = 0u;
  let particle = whitewater[index];
  if (particle.life <= 0.0 || (particle.bits & 3u) != 1u) {
    return;
  }
  let id = whitewater_id(particle.bits);
  let radius = pits[index].w;
  let isNew = radius == 0.0;
  let random = hash3(i32(id), i32(params.stepIndex), 17);
  if (isNew && hash1(random) >= controls.birthRate * params.dt / 0.15) {
    return;
  }

  let mapCell = min(vec2u(max(particle.position.xy, vec2f(0)) / params.foamMapCell), params.foamMapSize - 1u);
  let layers = foamLayers[mapCell.y * params.foamMapSize.x + mapCell.x];
  if (isNew && layers < controls.seedDensity) {
    return;
  }
  let seed = SMALLEST_PIT * (1.0 + 0.38 * hash1(id ^ 0x7c15u));
  let size = select(radius, seed, isNew);
  let cellSize = params.foamMapCell / f32(PIT_SPOTS);
  let side = vec2i(params.foamMapSize * PIT_SPOTS);
  let centre = vec2i(particle.position.xy / cellSize);
  let reach = i32(ceil((size + LARGEST_PIT + controls.wallSpacing) / cellSize));
  var shift = vec2f(0);
  var compression = 0.0;
  var strongest = 0.0;
  var partner = 0u;
  for (var y = max(centre.y - reach, 0); y <= min(centre.y + reach, side.y - 1); y++) {
    for (var x = max(centre.x - reach, 0); x <= min(centre.x + reach, side.x - 1); x++) {
      let spot = pitSpots[y * side.x + x];
      let other = spot & 0x3ffffu;
      if (spot == 0u || other == index) {
        continue;
      }
      let pit = pits[other];
      let offset = particle.position - pit.xyz;
      // Foam on another level, such as a wave above, does not matter.
      if (abs(offset.z) > 0.02) {
        continue;
      }
      let distance = length(offset.xy);
      let overlap = size + pit.w + controls.wallSpacing - distance;
      if (overlap <= 0.0) {
        continue;
      }
      if (isNew) {
        return;
      }
      let mass = size * size * size;
      let otherMass = pit.w * pit.w * pit.w;
      shift += offset.xy / max(distance, 1e-5) * overlap * otherMass / (mass + otherMass);
      let strain = overlap / min(size, pit.w);
      compression += strain;
      if (strain > strongest) {
        strongest = strain;
        partner = other + 1u;
      }
    }
  }

  let support = foam_support(mapCell);
  let limit = mix(seed, LARGEST_PIT, support * support);
  if (isNew || radius > limit) {
    // A cap drifting into thin foam gradually sinks back into the film.
    let exposed = select(max(limit, radius - 0.008 * params.dt), seed, isNew);
    whitewater[index].bits = whitewater_bits(1u, id, pit_root(exposed, hash1(random + 1u)));
  } else if (partner != 0u && support > 0.35) {
    // Squeezing from other sides helps the shared wall drain and rupture.
    let other = partner - 1u;
    let axis = particle.position.xy - pits[other].xy;
    let relative = whitewater[other].velocity.xy - particle.velocity.xy;
    let closing = max(dot(relative, axis) / max(length(axis), 1e-5), 0.0);
    // Large caps have more neighbours. Require stronger compression to
    // keep one cap from consuming the entire patch.
    let large = max(radius, pits[other].w);
    // Ease the cubic slowdown only for established caps surrounded by foam.
    // Keep the original response through the old default of 2.1.
    let relief =
      smoothstep(2.1, 8.0, controls.largeGrowth) * smoothstep(0.0024, 0.004, large) * smoothstep(0.55, 0.95, support);
    let resistance = 1.0 + pow(large / 0.0021, 3.0) * (1.0 - 0.9 * relief);
    let squeeze = smoothstep(0.004, 0.045, closing);
    // Allow mid-sized caps to coalesce further without accelerating new seeds.
    let growth = mix(1.0, controls.largeGrowth, smoothstep(0.0014, 0.0024, large));
    let rate = controls.mergeRate * growth * support * squeeze * (15.0 * compression + 155.0 * closing) / resistance;
    let pair = hash3(i32(min(index, other)), i32(max(index, other)), i32(params.stepIndex));
    if (hash1(pair) < rate * params.dt && radius < limit * 0.95) {
      partners[index] = partner;
    }
  }
  shift *= 0.6;
  whitewater[index].position += vec3f(shift * min(1.0, 0.33e-3 / max(length(shift), 1e-6)), 0);
}

// Mutual choices give disjoint pairs. Each invocation updates only its own cap.
// The smaller cap returns to fine foam. The survivor inherits its gas volume.
@compute @workgroup_size(256)
fn merge(@builtin(global_invocation_id) invocation: vec3u) {
  let index = list_index(invocation);
  if (index >= arrayLength(&partners) || partners[index] == 0u) {
    return;
  }
  let other = partners[index] - 1u;
  if (partners[other] != index + 1u) {
    return;
  }
  let a = pits[index].w;
  let b = pits[other].w;
  let volume = a * a * a + b * b * b;
  if (volume > LARGEST_PIT * LARGEST_PIT * LARGEST_PIT) {
    return;
  }
  let id = whitewater_id(whitewater[index].bits);
  var root = 0.0;
  if (a > b || (a == b && index > other)) {
    let random = hash1(hash3(i32(index), i32(params.stepIndex), 23));
    root = pit_root(pow(volume, 1.0 / 3.0), random);
    let centre = mix(pits[index].xy, pits[other].xy, b * b * b / volume);
    whitewater[index].position = vec3f(centre, pits[index].z);
  }
  whitewater[index].bits = whitewater_bits(1u, id, root);
}
