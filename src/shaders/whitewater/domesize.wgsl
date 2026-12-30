/*
 * How large the bubbles in foam are. Shared by the simulation (scatter, diffuse) and the renderer (domes), so all of
 * them agree about every single bubble. Needs `params`.
 *
 * Foam is made of bubbles of nearly one size, with a few larger ones pressed in between. A foam particle normally
 * stands for a small cluster of those fine bubbles. About one in thirty is a single, larger bubble instead, and one
 * in a hundred is a big one.
 */

/// Cells of the contact map along one cell of the foam map. The contact map remembers one foam particle per cell of 2 mm,
/// so that foam can find the bubbles it touches without a search.
const SPOTS = 3u;

/// Stable relative size of a Cove cap. Its neighbours move with the same particle.
fn cove_cap_size(id: u32) -> f32 {
  let u = max(0.0, (hash1(id ^ 0x3cd7u) - 0.946) / 0.054);
  return u * u * u * u * u;
}

/// Unconstrained radius before the surrounding foam limits growth.
fn cove_bead(size: f32, life: f32) -> f32 {
  return 0.00275 * params.bubbleSize * size * smooth_ramp(0.0, 0.55, life);
}

/// How many specks are drawn for one foam particle. The light levels of detail have few particles. One large speck for
/// each would blur every edge and close the small holes, while a few small ones in the same place keep foam fine. Only
/// drawing knows about them. Keep in step with foamCopies() in sim.ts.
fn foam_copies() -> u32 {
  return max(u32(0.8e6 / f32(params.maxWhitewater) + 0.5), 1u);
}

/// Which speck of its particle a vertex belongs to (x), and which corner of the square it is (y). All squares of a
/// particle are one triangle strip. Repeating the first and last corner of each joins them with triangles of no area.
fn foam_corner(vertex: u32) -> vec2u {
  if (foam_copies() == 1u) {
    return vec2u(0u, vertex);
  }
  return vec2u(vertex / 6u, clamp(vertex % 6u, 1u, 4u) - 1u);
}

/// Where a speck sits relative to its particle, in metres. `radius` is that of a speck. They spread over the area that one
/// large speck would cover, each in its own sector.
fn foam_scatter(id: u32, copy: u32, radius: f32) -> vec3f {
  let copies = f32(foam_copies());
  if (copies == 1.0) {
    return vec3f(0);
  }
  let random = hash3(i32(id), i32(copy), 29);
  let angle = 6.2832 * (hash1(id ^ 0x1e35u) + (f32(copy) + 0.7 * hash1(random)) / copies);
  let reach = radius * 1.7 * sqrt(copies) * sqrt(hash1(random + 1u));
  return vec3f(cos(angle), sin(angle), 0.0) * reach;
}

/// Room a foam particle takes up, as a radius in metres: that of its large bubble, or half the distance between clusters
/// in a closed layer. On calm water foam may pile up, so there it is less. More particles in the pool each stand for less
/// foam and sit closer.
fn contact_radius(bits: u32, life: f32) -> f32 {
  let fine = 0.78e-3 * sqrt(1.4e6 / f32(params.maxWhitewater)) * (1.0 - 0.7 * params.calm);
  return max(fine, dome_radius(bits, life));
}

/// Radius in metres of a foam particle that is one larger bubble, when it sits in dense foam; 0 for a cluster of fine
/// ones. `bits` are those of the particle. In churning water there are no large bubbles: they grow with the time that
/// the water has been quiet. `life` is the remaining life: a bubble shrinks as it runs out, instead of popping from full
/// size.
fn dome_radius(bits: u32, life: f32) -> f32 {
  let id = whitewater_id(bits);

  // With fewer particles in the pool the shares are higher, so every quality level shows about as many bubbles.
  let poolScale = 1.4e6 / f32(params.maxWhitewater);
  let bigShare = 0.010 * poolScale;
  let middleShare = 0.035 * poolScale;

  // The constant only makes this random number independent of others drawn from the same id.
  let pick = hash1(id ^ 0x5bd1u);
  if (pick >= bigShare + middleShare) {
    return 0.0;
  }

  // Within its share the same number is evenly spread from 0 to 1 once more, and chooses the size. The powers keep the
  // largest ones rare: 1.2 to 2.4 mm for big bubbles, 0.4 to 1.2 mm for the others.
  var radius = 0.0;
  if (pick < bigShare) {
    let u = pick / bigShare;
    radius = 1.2e-3 + 1.2e-3 * u * u * u;
  } else {
    let u = (pick - bigShare) / middleShare;
    radius = 0.4e-3 + 0.8e-3 * u * u;
  }
  return params.bubbleSize * radius * whitewater_rest(bits) * clamp(0.15 + 0.7 * life, 0.0, 1.0);
}
