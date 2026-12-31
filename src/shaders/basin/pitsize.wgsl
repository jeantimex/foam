/*
 * The bubbles that one can tell apart in the foam of the basin: how large they are. Shared by the kernels that pack them
 * (claim.wgsl, packing.wgsl) and the pass that draws them (pits.wgsl). Needs records.wgsl and `params`.
 *
 * Foam is a thick white layer of bubbles too fine to see. Set into it are clear ones. Every foam particle can carry one, but
 * most have no room for it.
 */

/// Cells of the map of bubbles along one cell of the foam map.
const PIT_SPOTS = 3u;
/// Radius of the largest bubble and of the smallest that is drawn, in metres.
const LARGEST_PIT = 0.0085;
const SMALLEST_PIT = 1.0e-3;

fn cap_strain(radius: f32, v: vec2f) -> f32 {
  return min(0.17, length(v) * 0.75) * smoothstep(0.003, 0.016, radius);
}

// Extra reach of the projected ellipse along the line joining two caps.
fn cap_extension(radius: f32, v: vec2f, axis: vec2f) -> f32 {
  let stretch = 1.0 + cap_strain(radius, v);
  let cosine = dot(axis, v) / max(length(v), 1e-6);
  return radius * (sqrt(1.0 + (stretch * stretch - 1.0) * cosine * cosine) - 1.0);
}

fn max_cap() -> f32 {
  return select(LARGEST_PIT, 0.046, params.outlet.w > 0.0);
}

fn spots_per_cell() -> u32 {
  return select(PIT_SPOTS, 1u, params.outlet.w > 0.0);
}

/// Present radius. It is kept in the bits that hold `rest` in the sea, finer for small bubbles.
fn pit_radius(bits: u32) -> f32 {
  let root = whitewater_rest(bits);
  return max_cap() * root * root;
}

/// The bits that stand for a radius. `random` from 0 to 1 rounds fairly.
fn pit_root(radius: f32, random: f32) -> f32 {
  return clamp(sqrt(radius / max_cap()) + random / 63.0, 0.0, 1.0);
}
