/*
 * Foam cohesion: turns the map of foam thickness into a potential that foam slides down.
 *
 * Real foam holds together. Its bubbles push each other apart where they are crowded, and surface tension draws them
 * towards foam a little further away, so foam that has thinned out gathers again. Comparing every pair of particles
 * would be far too slow, so both effects are computed on a flat map seen from above and handed back as one potential per
 * map cell. diffuse.wgsl then moves foam against the slope of that number. Too much attraction pulls a sheet apart
 * into ropes.
 *
 * When:   every step, after raft.wgsl and before diffuse.wgsl. Two passes: `across`, then `main`.
 * Input:  foamLayers. Output: foamPotential, in m²/s, so that its slope is directly a velocity in m/s.
 */

/// Foam per area, one value per map cell. 1 = one closed layer of bubbles.
@group(0) @binding(1) var<storage, read> foamLayers: array<f32>;
/// The same map blurred along x only: the result of the first pass and the input of the second.
@group(0) @binding(2) var<storage, read_write> foamLayersBlurred: array<f32>;
/// x: potential (low attracts, high repels). y: surrounding foam in layers.
@group(0) @binding(3) var<storage, read_write> foamPotential: array<vec2f>;

/// Sample every other 6 mm cell. The narrower close-up kernel reaches 72 mm instead of 96 mm.
fn reach() -> i32 {
  return select(8, 6, COVE_FOAM);
}

const STRIDE = 2;

/// Strength of the attraction, m²/s. Every speck drifts towards the centre of the foam around it. For a Gaussian
/// neighbourhood that centre lies along the slope of the logarithm of the amount of foam, so sparse foam gathers as
/// readily as dense foam does, and scattered specks draw together into threads and a net. On a calm sea nothing tears
/// foam apart again, so it is much weaker there, or every net would shrink to round blobs.
const GATHER = 1.2e-3;

/// The same pull on rough water, m²/s.
const ROUGH_GATHER = 0.25 * GATHER;

/// How much of the pull between bubbles that touch is left on rough water.
const FRAY = 0.65;

/// How hard a gap inside foam on rough water draws in the foam around it, m²/s.
const CLOSE = 1.6e-3;

/// How hard foam on calm water is drawn onto the threads of the net (threads.wgsl), m²/s. It opens round holes, at a few
/// centimetres per second. Waves are far stronger and wipe this out.
const TEAR = 2.0e-3;

/// How hard the small islands in the holes of the net hold on to their foam, m²/s. Over their few millimetres this is
/// steeper than the slope towards the threads.
const HOLD = 7.0e-4;

/// How hard crowded foam on calm water spreads, m²/s. Less of it makes the ridges higher and narrower.
const RIDGE = 4.0e-5;

/// Gaussian with a standard deviation of 3 samples (2 in close-up).
/// Divide by the sum over the sampled interval to preserve a uniform layer.
fn weight(i: i32) -> f32 {
  return exp(-f32(i * i) / select(18.0, 8.0, COVE_FOAM)) / select(7.47, 5.008, COVE_FOAM);
}

/// First pass: blur along x. A Gaussian blur in 2D equals one along x followed by one along y, which needs
/// two short rows of samples per cell.
@compute @workgroup_size(8, 8)
fn across(@builtin(global_invocation_id) invocation: vec3u) {
  // Workgroups cover whole 8 x 8 tiles, so some invocations fall outside the map.
  if (any(invocation.xy >= params.foamMapSize)) {
    return;
  }

  let mapSize = vec2i(params.foamMapSize);
  let cell = vec2i(invocation.xy);

  var sum = 0.0;
  for (var i = -reach(); i <= reach(); i++) {
    // Thickness counts up to 1.6 layers only, or a single thick pile would attract everything around it.
    // Beyond the edge the last cell is repeated.
    sum += min(foamLayers[cell.y * mapSize.x + clamp(cell.x + i * STRIDE, 0, mapSize.x - 1)], 1.6) * weight(i);
  }
  foamLayersBlurred[cell.y * mapSize.x + cell.x] = sum;
}

/// Second pass: blur along y, then combine repulsion and attraction into the potential.
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) invocation: vec3u) {
  if (any(invocation.xy >= params.foamMapSize)) {
    return;
  }

  let mapSize = vec2i(params.foamMapSize);
  let cell = vec2i(invocation.xy);

  // Finished blur: the average amount of foam in the neighbourhood.
  var blurred = 0.0;
  for (var i = -reach(); i <= reach(); i++) {
    blurred += foamLayersBlurred[clamp(cell.y + i * STRIDE, 0, mapSize.y - 1) * mapSize.x + cell.x] * weight(i);
  }

  let layers = foamLayers[cell.y * mapSize.x + cell.x];

  // Repulsion without cohesion: only crowding matters, and it starts at about a third of a layer.
  let crowding = clamp(layers - 0.35, 0.0, 8.0);

  // Bubbles that touch hold on to each other. So as foam closes up to about half a layer the potential falls, which
  // draws specks together, and beyond that it rises, which pushes crowds apart. Between the two, foam settles into rafts
  // of about one layer with open water around them, much as oil and water part. The strengths were tuned by eye.
  let packing = min(layers, 3.0) - 0.55;
  // Keep sparse bridges from contracting into beads without weakening crowd repulsion.
  let compression = select(packing, max(packing, 0.0), COVE_FOAM);
  let contact = 9.0e-4 * compression * compression;

  // Without cohesion only the push is left. On top comes the pull towards foam further away.
  let pressure = mix(7.5e-4 * crowding, contact, min(params.cohesion, 1.0));
  if (COVE_FOAM) {
    // The log gradient pulls hardest on isolated fragments. Keep the pull
    // bounded so shear can draw out a trailing strand instead of a disk.
    let pull = 6.0e-4 * params.cohesion * blurred;
    // Exchange foam between peaks and thin spots inside the same patch.
    let interior = smooth_ramp(0.035, 0.24, blurred);
    let fill = 4.5e-4 * interior * (blurred - min(layers, 0.85)) * min(params.cohesion, 1.0);
    foamPotential[cell.y * mapSize.x + cell.x] = vec2f(pressure - pull - fill, blurred);
    return;
  }

  // Both pulls act like surface tension: too strong, and they round off every patch and every hole in it, like drops of
  // oil. In waves they are therefore weak enough for the eddies in diffuse.wgsl to fray the edges.
  // In waves, thin foam and the edges of a patch hold together, which gives lace instead of loose grains. Well inside
  // thick foam the same pull would part it into ropes with holes between them. There it gives way to the opposite: a
  // gap draws in the foam around it and closes, which also joins the rim that the swell leaves along a rock to the
  // patch beside it.
  let surrounded = smooth_ramp(0.35, 0.75, blurred);
  let sheet = contact - CLOSE * (min(blurred, 1.0) - min(layers, 1.0));
  let rough =
    mix(
      7.5e-4 * crowding,
      mix(contact * select(FRAY, 1.0, packing > 0.0), sheet, surrounded),
      min(params.cohesion, 1.0),
    ) - ROUGH_GATHER * params.cohesion * log(blurred + 0.02);

  // On calm water foam lies in threads. Everything is drawn towards the middle line of the nearest thread and pushes
  // back only where it is crowded. The two balance in a rounded ridge: thickest along the middle, thinning out to
  // nothing at the edge. The square root rounds off the bottom of the valley.
  // Where a hole is closed the valley goes on falling towards its middle.
  let place = (vec2f(cell) + 0.5) * params.foamMapCell;
  let gap = min(thread_gap(place), 0.8);
  let hold = HOLD * island(place, gap);
  let still =
    RIDGE * min(layers, 9.0) * min(layers, 9.0)
      - hold
      + TEAR * select(gap, sqrt(gap * gap + 0.004) - 0.0632, gap > 0.0)
      - 0.35 * GATHER * params.cohesion * log(blurred + 0.02);

  foamPotential[cell.y * mapSize.x + cell.x] = vec2f(mix(rough, still, smooth_ramp(0.2, 0.9, params.calm)), blurred);
}
