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
/// Gas of a parcel that has no cap yet: radius cubed. While its cap comes through the surface it runs from -1 to 0.
@group(0) @binding(6) var<storage, read_write> airVolume: array<f32>;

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
  let faucet = params.outlet.w > 0.0;
  let gas = max(airVolume[index], 0.0);
  if (faucet && !isNew) {
    // Packing runs twice per step. A cap takes a quarter of a second to come through.
    airVolume[index] = min(min(airVolume[index], 0.0) + 2.0 * params.dt, 0.0);
  }
  if (isNew && faucet && gas <= 0.0) {
    return;
  }
  let random = hash3(i32(id), i32(params.stepIndex), 17);
  if (isNew && hash1(random) >= controls.birthRate * params.dt / 0.15) {
    return;
  }

  let mapCell = min(vec2u(max(particle.position.xy, vec2f(0)) / params.foamMapCell), params.foamMapSize - 1u);
  let layers = foamLayers[mapCell.y * params.foamMapSize.x + mapCell.x];
  if (isNew && layers < controls.seedDensity) {
    return;
  }
  let variation = hash1(id ^ 0x7c15u);
  let seed = max(select(SMALLEST_PIT * (1.0 + 0.38 * variation), 0.0, faucet), pow(gas, 1.0 / 3.0));
  let size = select(radius, seed, isNew);
  let cellSize = params.foamMapCell / f32(spots_per_cell());
  let side = vec2i(params.foamMapSize * spots_per_cell());
  let centre = vec2i(particle.position.xy / cellSize);
  // Allow for the long axis of caps stretched by the current.
  let extent = select(1.0, 1.17, faucet);
  let reach = i32(ceil(((size + max_cap()) * extent + controls.wallSpacing) / cellSize));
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
      if (abs(offset.z) > select(0.02, max(0.02, size + pit.w), faucet)) {
        continue;
      }
      let distance = length(offset.xy);
      var overlap = size + pit.w + controls.wallSpacing - distance;
      if (faucet) {
        let axis = offset.xy / max(distance, 1e-5);
        overlap +=
          cap_extension(size, particle.velocity.xy, axis) + cap_extension(pit.w, whitewater[other].velocity.xy, axis);
      }
      if (overlap <= 0.0) {
        continue;
      }
      if (isNew) {
        // A large bubble under the tap breaks through between small caps, which then make way for it.
        if (faucet && pit.w < 0.6 * size) {
          continue;
        }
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

  // Individual tap bubbles also float on open water away from the impact.
  let support = select(foam_support(mapCell), 1.0, faucet);
  let limit = mix(seed, max_cap(), support * support);
  if (isNew || radius > limit) {
    // A cap drifting into thin foam gradually sinks back into the film.
    let exposed = select(max(limit, radius - 0.008 * params.dt), seed, isNew);
    if (isNew) {
      airVolume[index] = select(0.0, -1.0, faucet);
    }
    whitewater[index].bits = whitewater_bits(1u, id, pit_root(exposed, hash1(random + 1u)));
  } else if (partner != 0u && support > 0.35) {
    // Squeezing from other sides helps the shared wall drain and rupture.
    let other = partner - 1u;
    let axis = particle.position.xy - pits[other].xy;
    let relative = whitewater[other].velocity.xy - particle.velocity.xy;
    let closing = max(dot(relative, axis) / max(length(axis), 1e-5), 0.0);
    // Large caps have more neighbours. Require stronger compression to
    // keep one cap from consuming the entire patch.
    let large = max(radius, pits[other].w) * select(1.0, 0.11, faucet);
    // Ease the cubic slowdown only for established caps surrounded by foam.
    // Keep the original response through the old default of 2.1.
    let relief =
      smoothstep(2.1, 8.0, controls.largeGrowth) * smoothstep(0.0024, 0.004, large) * smoothstep(0.55, 0.95, support);
    let resistance = 1.0 + pow(large / 0.0021, 3.0) * (1.0 - 0.9 * relief);
    let squeeze = smoothstep(0.004, select(0.045, 0.026, faucet), closing);
    // Allow mid-sized caps to coalesce further without accelerating new seeds.
    let growth = mix(1.0, controls.largeGrowth, smoothstep(0.0014, 0.0024, large));
    let rate =
      controls.mergeRate
        * growth
        * support
        * squeeze
        * (15.0 * compression + 155.0 * closing)
        / resistance
        * select(1.0, 3.0, faucet);
    let pair = hash3(i32(min(index, other)), i32(max(index, other)), i32(params.stepIndex));
    if (hash1(pair) < rate * params.dt && radius < limit * 0.95) {
      partners[index] = partner;
    }
  }
  shift *= 0.6;
  // Resolve a comparable fraction of a tap cap's radius each pass, even after growth.
  let maxShift = select(0.33e-3, 0.32 * size, faucet);
  whitewater[index].position += vec3f(shift * min(1.0, maxShift / max(length(shift), 1e-6)), 0);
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
  if (volume > max_cap() * max_cap() * max_cap()) {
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
