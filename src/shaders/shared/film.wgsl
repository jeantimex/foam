/*
 * From light to brightness on the screen. All scenes use the same curve, so that wood and room look alike in them.
 */

/// Brightness on the screen for light of 2^-10, 2^-9.49 and so on: a curve like that of film, with strong contrast.
const FILM =
  array<f32, 32>(
    0,
    0.001,
    0.002,
    0.004,
    0.008,
    0.012,
    0.02,
    0.034,
    0.052,
    0.079,
    0.114,
    0.165,
    0.231,
    0.318,
    0.416,
    0.522,
    0.624,
    0.718,
    0.796,
    0.859,
    0.906,
    0.937,
    0.961,
    0.976,
    0.985,
    0.992,
    0.996,
    0.998,
    1,
    1,
    1,
    1,
  );

fn develop(light: f32) -> f32 {
  let place = clamp((log2(max(light, 1e-5)) + 10.0) * (63.0 / 32.0), 0.0, 30.999);
  let i = u32(place);
  var film = FILM;
  return mix(film[i], film[i + 1u], fract(place));
}
