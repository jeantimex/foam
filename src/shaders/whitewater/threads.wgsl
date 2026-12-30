/*
 * The pattern of old foam on calm water: a net of threads around open, roundish holes. Such a net is what remains when a
 * film of foam tears. In the holes float small islands, scraps that were left behind.
 *
 * Shared by emit.wgsl, which lays foam down along the threads, and cohere.wgsl, which keeps the holes open. Both have to
 * see the same net. Needs `params` and the noise of common.wgsl.
 */

/// In Cove, detached foam should come from breaking threads.
override COVE_FOAM: bool = false;

/// How far a point is from the nearest thread: 0 on it, up to about 1 in the middle of a hole. One unit is about 10 cm.
/// Some holes stay closed. Inside those the value falls below 0 instead, so that foam is thickest in their middle.
///
/// One point is scattered per square of 10 cm. Threads run where the two nearest points are equally far away (Worley
/// 1996).
fn thread_gap(position: vec2f) -> f32 {
  let p = vec3f(position, params.time * 0.02);
  let bent = position * 10.0 + vec2f(noise(p * 14.0 + 5.0), noise(p * 14.0 + 9.0)) * 0.55;
  let square = vec2i(floor(bent));
  var closed = 0.0;
  var nearest = 9.0;
  var second = 9.0;
  for (var i = 0; i < 9; i++) {
    let corner = square + vec2i(i % 3, i / 3) - 1;
    let seed = hash3(corner.x, corner.y, 71);

    // The points wander, so that holes open and close over time.
    let sway = 0.5 + 0.45 * sin(vec2f(hash1(seed), hash1(seed + 1u)) * 6.2832 + params.time * 0.12);
    let gap = distance(bent, vec2f(corner) + sway);
    second = min(second, max(nearest, gap));
    if (gap < nearest) {
      nearest = gap;

      // About one in five is closed at any time. Each opens and closes over a minute or two.
      closed = smooth_ramp(0.60, 0.90, sin(hash1(seed + 2u) * 6.2832 + params.time * 0.07));
    }
  }
  return (second - nearest) * mix(1.0, -0.85, closed);
}

/// Small islands of foam in the holes of the net: 1 in the middle of one, falling to 0 at its edge and beyond. `gap` is
/// what thread_gap returns for the same position.
///
/// At most one lies in each square of 4 cm. They are 10 to 28 mm wide, small ones being the most common.
fn island(position: vec2f, gap: f32) -> f32 {
  if (COVE_FOAM) {
    return 0.0;
  }
  // Not in or next to a thread, whose foam it would only make patchy.
  let open = smooth_ramp(0.10, 0.20, gap);
  if (open <= 0.0) {
    return 0.0;
  }

  let bent = position * 25.0 + noise(vec3f(position * 40.0, params.time * 0.05)) * 0.25;
  let square = vec2i(floor(bent));
  let seed = hash3(square.x, square.y, 113);

  // Each comes and goes within a minute or so, and most of the squares have one.
  let presence = smooth_ramp(-0.8, -0.4, sin(hash1(seed) * 6.2832 + params.time * 0.15));
  let size = hash1(seed + 1u);
  let radius = (0.13 + 0.22 * size * size) * presence;
  if (radius < 0.04) {
    return 0.0;
  }

  // It wanders about its square but never across the border, so that no other square has to be looked at.
  let sway = 0.5 + 0.5 * sin(vec2f(hash1(seed + 2u), hash1(seed + 3u)) * 6.2832 + params.time * 0.10);
  let centre = mix(vec2f(radius), vec2f(1.0 - radius), sway);
  return open * max(1.0 - distance(fract(bent), centre) / radius, 0.0);
}
