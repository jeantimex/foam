/*
 * How water bends and mirrors light.
 */

/// How much slower light is in water than in air.
const WATER_INDEX = 1.333;

/// Share of light that a smooth surface mirrors (Fresnel). `ratio` is the index of the far side over that of the near
/// one. Returns 1 when nothing gets through.
fn mirrored(cosine: f32, ratio: f32) -> f32 {
  let g2 = ratio * ratio - 1.0 + cosine * cosine;
  if (g2 <= 0.0) {
    return 1.0;
  }
  let g = sqrt(g2);
  let a = (g - cosine) / (g + cosine);
  let b = (cosine * (g + cosine) - 1.0) / (cosine * (g - cosine) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}

/// A ray after it has crossed a surface or bounced back from it.
struct Bend {
  direction: vec3f,
  inside: bool,
  /// Share of the light that is mirrored.
  mirrored: f32,
}

/// Send a ray through the surface. If it cannot leave the water, it is mirrored back into it.
fn bend(direction: vec3f, outward: vec3f, inside: bool) -> Bend {
  let n = select(outward, -outward, inside);
  let cosine = clamp(-dot(direction, n), 0.0, 1.0);
  let ratio = select(WATER_INDEX, 1.0 / WATER_INDEX, inside);
  let share = mirrored(cosine, ratio);
  if (share >= 1.0) {
    return Bend(reflect(direction, n), inside, 1.0);
  }
  let through = direction / ratio + n * (cosine / ratio - sqrt(1.0 - (1.0 - cosine * cosine) / (ratio * ratio)));
  return Bend(normalize(through), !inside, share);
}
