/*
 * Bubbles as thin films that mirror the room, in the colours of their thickness, and drops of water.
 */

/// Colours of light mirrored by a film, by its thickness (bubble/interference.ts).
@group(2) @binding(7) var interferenceTexture: texture_2d<f32>;
/// Distance to the steel in metres (bubbleview.wgsl).
@group(2) @binding(8) var steelDistance: texture_2d<f32>;

/// Share of light mirrored by a film, by colour. Its two faces reflect the same amount, and the two
/// reflections strengthen or cancel each other depending on thickness, angle and wavelength.
fn film_mirror(c: f32, thickness: f32) -> vec3f {
  let inside = sqrt(1.0 - (1.0 - c * c) / (WATER_INDEX * WATER_INDEX));
  let wave = textureSampleLevel(interferenceTexture, linearSampler, vec2f(thickness * inside, 0.5), 0.0).rgb;
  let face = mirrored(c, WATER_INDEX);
  return 4.0 * face / ((1.0 + face) * (1.0 + face)) * mix(vec3f(0.5), wave, scene.look.x);
}

/// Width of the bead of liquid along the edge of a hole
const BEAD = 0.03;

@fragment
fn foamView(in: FoamOut) -> @location(0) vec4f {
  return film_light(FilmOut(in.position, in.world, in.normal, in.thickness, in.height, in.edge));
}

@fragment
fn filmView(in: FilmOut) -> @location(0) vec4f {
  return film_light(in);
}

fn film_light(in: FilmOut) -> vec4f {
  // Across the surface, away from a hole
  let away = dpdx(in.world) * dpdx(in.edge) + dpdy(in.world) * dpdy(in.edge);
  // How far apart neighbouring pixels look after the reflection
  let spread = 2.0 * max(length(dpdx(in.normal)), length(dpdy(in.normal)));
  // For the mirror image this is a single pixel: nothing is in the way.
  let steel = textureLoad(steelDistance, min(vec2u(in.position.xy), textureDimensions(steelDistance) - 1u), 0).r;
  if (distance(in.world, scene.eye.xyz) * SCALE > steel) {
    discard;
  }
  let p = to_scene(in.world);
  let direction = to_scene_direction(normalize(in.world - scene.eye.xyz));
  var n = normalize(to_scene_direction(in.normal));
  // At the foot the film widens into the water, and its surface curves out to meet it.
  // Where that is narrower than a pixel, it is drawn a pixel wide and fainter.
  let wide = max(0.022, 0.8 * fwidth(in.height));
  let foot = exp(-in.height / wide) * 0.022 / wide;
  if (in.edge < 0.0) {
    discard;
  }
  n = normalize(mix(n, vec3f(0, 0, 1), 0.85 * foot));
  let bead = in.edge < BEAD;
  if (bead) {
    let x = 2.0 * max(in.edge, 0.0) / BEAD - 1.0;
    n = normalize(n * sqrt(max(1.0 - x * x, 0.02)) + to_scene_direction(away / max(length(away), 1e-9)) * x);
  }
  n *= -sign(dot(n, direction) + 1e-6);
  let c = clamp(-dot(n, direction), 0.0, 1.0);
  let thick = 2.0 * mirrored(c, WATER_INDEX) / (1.0 + mirrored(c, WATER_INDEX));
  let share = mix(film_mirror(c, in.thickness), vec3f(thick), select(foot, 1.0, bead));
  let out = reflect(direction, n);
  // A pixel that sees a wide piece of the room gets its mean.
  let blur = clamp(log2(spread * f32(textureDimensions(environmentTexture).x) / FULL_TURN), 0.0, 6.0);
  var light = scene_with_water(p + n * 1e-4, out, blur);
  if (!sun_blocked(p)) {
    light += sun_disc(out) * min(1.0, 0.0004 / max(spread * spread, 1e-9));
  }
  return vec4f(min(light * share, vec3f(30)), dot(share, vec3f(0.2126, 0.7152, 0.0722)));
}

/// A drop of water: a ball that mirrors the room and shows it upside down through itself
@fragment
fn dropView(in: DropOut) -> @location(0) vec4f {
  if (dot(in.across, in.across) > 1.0) {
    discard;
  }
  let steel = textureLoad(steelDistance, min(vec2u(in.position.xy), textureDimensions(steelDistance) - 1u), 0).r;
  if (distance(in.world, scene.eye.xyz) * SCALE > steel) {
    discard;
  }
  let p = to_scene(in.world);
  let direction = to_scene_direction(normalize(in.world - scene.eye.xyz));
  let n = to_scene_direction(dropNormal(in));
  let first = bend(direction, n, false);
  // Inside a ball the ray meets the far side at the angle it came in with.
  let far = normalize(n + 2.0 * dot(first.direction, -n) * first.direction);
  let second = bend(first.direction, far, true);
  let out = reflect(direction, n);
  var mirror = scene_with_water(p, out, 3.0);
  if (!sun_blocked(p)) {
    mirror += sun_disc(out);
  }
  let through = scene_with_water(p, second.direction, 3.0);
  return vec4f(min(mix(through, mirror, first.mirrored), vec3f(20)), 1.0);
}
