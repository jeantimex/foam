/*
 * How the brushed steel and the wooden floor look, lit from all around and by the sun, above and under water.
 *
 * Shared by the basin and the soap bubbles. Each brings its own `direct_sun`, which knows what throws a shadow there.
 */

/// Light from all around on the steel (bounce.wgsl).
@group(1) @binding(6) var<storage, read> bounceSums: array<vec4f>;
/// Sunlight on the steel that came through water (photons.wgsl).
@group(1) @binding(7) var<storage, read> photonSums: array<u32>;

/// Of the light that steel sends up through water, the surface throws this share back down.
const TRAPPED = 0.475;
/// Brightest sunlight behind water, relative to the open sun.
const BRIGHTEST = 2.5;

/// Light that arrives at a place on the steel from all around.
fn bounced_light(face: u32, uv: vec2f) -> vec3f {
  let place = clamp(uv * f32(BOUNCE_TILE) - 0.5, vec2f(0), vec2f(f32(BOUNCE_TILE) - 1.001));
  let base = vec2u(place);
  let f = place - vec2f(base);
  let first = (face * BOUNCE_TILE + base.y) * BOUNCE_TILE + base.x;
  let low = mix(bounceSums[first], bounceSums[first + 1u], f.x);
  let high = mix(bounceSums[first + BOUNCE_TILE], bounceSums[first + BOUNCE_TILE + 1u], f.x);
  let sum = mix(low, high, f.y);
  return PI * sum.xyz / max(sum.w, 1.0);
}

/// Sunlight at a place on the steel that came through water, smoothed over 3 x 3 texels.
fn sun_through_water(face: u32, uv: vec2f) -> vec3f {
  let size = f32(PHOTON_TILE);
  let place = clamp(uv * size, vec2f(1), vec2f(size - 1.01));
  let texel = vec2u(place);
  let f = place - vec2f(texel) - 0.5;
  let weights = array(0.5 * (0.5 - f) * (0.5 - f), 0.75 - f * f, 0.5 * (0.5 + f) * (0.5 + f));
  var sum = 0.0;
  for (var i = 0u; i < 9u; i++) {
    let offset = vec2u(i % 3u, i / 3u);
    let other = min(texel + offset - 1u, vec2u(PHOTON_TILE - 1u));
    let index = (face * PHOTON_TILE + other.y) * PHOTON_TILE + other.x;
    sum += weights[offset.x].x * weights[offset.y].y * f32(photonSums[index]);
  }
  let texelArea = faces[face].area / (size * size);
  let light = sum / 4096.0 * shot.photonSpacing * shot.photonSpacing / texelArea;
  // A drop in the air gathers the sun in a spot smaller than a texel. That would only flicker.
  return SUNLIGHT * min(light, BRIGHTEST);
}

/// Light of steel that is as rough as can be. Where steel is seen in other steel or in water, nobody can tell.
fn matt_steel(hit: Hit, p: vec3f, n: vec3f, inWater: bool, careful: bool) -> vec3f {
  return sunlit_steel(hit, direct_sun(p + n * 2e-4, n, careful), inWater, careful);
}

/// The same where `sunny`, the result of `direct_sun`, is known already.
fn sunlit_steel(hit: Hit, sunny: f32, inWater: bool, careful: bool) -> vec3f {
  var light = bounced_light(hit.face, hit.uv) + SUNLIGHT * sunny;
  if (careful) {
    light += sun_through_water(hit.face, hit.uv);
  }
  var color = STEEL;
  if (inWater) {
    // Under water it looks darker, like anything wet: a part of its light is mirrored back at
    // the surface and hits it again.
    color *= 0.934 / (WATER_INDEX * WATER_INDEX) / (1.0 - TRAPPED * STEEL);
  }
  return color * light / PI;
}

/// Normal of the steel on the side a ray comes from.
fn steel_normal(face: u32, direction: vec3f) -> vec3f {
  let n = faces[face].normal;
  return select(n, -n, dot(n, direction) > 0.0);
}

/// How a surface mirrors.
struct Finish {
  /// Two directions along the surface.
  frame: mat2x3f,
  /// How rough it is in both.
  roughness: vec2f,
  /// Share of light that it mirrors when seen from straight above.
  base: vec3f,
}

fn reflected_fixture(origin: vec3f, direction: vec3f, t: f32) -> vec3f {
  let p = origin + direction * t;
  return fixture_light(p, direction, fixture_normal(p - params.outlet.xyz));
}

/// A glossy place that is seen: the light it sends out by itself, and what is needed to find what it mirrors.
///
/// Compilers copy a function to every place that calls it, and `surface_light` is by far the longest. A shader that
/// sees steel and ground should prepare a `Surface` for either and call `surface_light` in one place.
struct Surface {
  /// Matt light and sun.
  color: vec3f,
  /// Where mirrored rays start.
  p: vec3f,
  n: vec3f,
  direction: vec3f,
  finish: Finish,
  /// Number of directions to look in, how blurred the room is, and how far the directions are turned: 1 is a full turn.
  count: u32,
  blur: f32,
  jitter: f32,
  inWater: bool,
}

/// All light of a surface. What it mirrors is the mean of a few directions.
fn surface_light(surface: Surface) -> vec3f {
  let p = surface.p;
  let n = surface.n;
  let direction = surface.direction;
  let finish = surface.finish;
  let count = surface.count;
  let blur = surface.blur;
  let inWater = surface.inWater;
  let toEye = -direction;
  let a = finish.roughness;
  let local = vec3f(toEye * finish.frame, max(dot(toEye, n), 1e-3));
  // Pick facets that the eye can see, in proportion to how much of them it sees (Dupuy and Benyoub 2023).
  let stretched = normalize(vec3f(a * local.xy, local.z));
  var sum = vec3f(0);
  for (var i = 0u; i < count; i++) {
    let angle = 2.0 * PI * fract(surface.jitter + f32(i) * 0.618034);
    let z = 1.0 - (f32(i) + 0.5) / f32(count) * (1.0 + stretched.z);
    let ring = sqrt(max(1.0 - z * z, 0.0));
    let cap = vec3f(ring * cos(angle), ring * sin(angle), z) + stretched;
    let facet = normalize(vec3f(a * cap.xy, max(cap.z, 1e-4)));
    let halfway = finish.frame * facet.xy + n * facet.z;
    let out = reflect(direction, halfway);
    let nl = dot(out, n);
    if (nl <= 0.0) {
      continue;
    }
    let slope = a * (out * finish.frame) / nl;
    let masking = 2.0 / (1.0 + sqrt(1.0 + dot(slope, slope)));
    let fresnel = finish.base + (1.0 - finish.base) * pow(1.0 - max(dot(toEye, halfway), 0.0), 5.0);
    let hit = hit_steel(p, out, FAR);
    var light = vec3f(0);
    var mixer = FAR;
    if (!inWater && finish.base.x > 0.1) {
      mixer = fixture_distance(p, out, hit.distance);
    }
    if (mixer < FAR) {
      light = reflected_fixture(p, out, mixer);
    } else if (hit.distance < FAR) {
      let there = p + out * hit.distance;
      // Only the ground, which is very rough, needs to know where the sun falls on the steel.
      light =
        select(
          matt_steel(hit, there, steel_normal(hit.face, out), false, false),
          STEEL * bounced_light(hit.face, hit.uv) / PI,
          finish.base.x > 0.1,
        );
    } else if (inWater) {
      // Up through the surface, as if it were level. Flat rays stay in the water, which is as bright as its floor.
      let bent = bend(out, vec3f(0, 0, 1), true);
      light = select(surroundings(bent.direction, blur), 0.5 * sky_light() / PI, bent.inside || out.z <= 0.0);
    } else if (out.z > 0.0) {
      light = surroundings(out, blur);
    } else {
      light = ground_glow(p + out * hit_ground(p, out), out);
    }
    sum += light * fresnel * masking;
  }
  return surface.color + sum / f32(count);
}

/// The wooden floor, seen directly.
fn ground(p: vec3f, direction: vec3f, jitter: f32) -> vec3f {
  return surface_light(ground_surface(p, direction, jitter));
}

fn ground_surface(p: vec3f, direction: vec3f, jitter: f32) -> Surface {
  let n = vec3f(0, 0, 1);
  let start = p + n * 2e-4;
  let pixel = distance(p, shot.eye) * 2.0 * shot.tanHalfHeight / shot.resolution.y / max(-direction.z, 0.1);
  let wood = boards(p, max(log2(pixel / WOOD_SIZE * 1024.0), 0.0));
  let finish = Finish(tangents(n), vec2f(GROUND_ROUGHNESS * GROUND_ROUGHNESS), vec3f(GLOSS));
  let sunny = select(1.0, 0.0, sun_blocked(start));
  let color = wood * ground_light(p, sunny) / PI + ground_sun(direction, sunny);
  return Surface(color, start, n, direction, finish, 24u, 4.0, 0.1 * jitter, false);
}

// ---- Brushed steel ----

/// Share of the light that brushed steel scatters in all directions. It mirrors the rest.
const SCATTERED = 0.16;
/// Roughness along the brushed lines and across them. Across is larger, which draws reflections out into streaks.
const BRUSHED = vec2f(0.05, 0.22);
/// Radius of its edges and corners in metres.
const EDGE = 0.007;

/// Normal of the steel with rounded edges. The faces are flat, but no edge in a kitchen is perfectly sharp, and
/// the light along the edges is what makes metal look solid.
fn rounded_normal(p: vec3f, n: vec3f) -> vec3f {
  let corners = array(vec3f(1, -1, -1), vec3f(-1, -1, 1), vec3f(-1, 1, -1), vec3f(1, 1, 1));
  var slope = vec3f(0);
  for (var i = 0; i < 4; i++) {
    slope += corners[i] * sink_distance(p + corners[i] * EDGE * 0.577);
  }
  return normalize(slope + n * 1e-5);
}

/// Steel as seen directly, through water or not. `turn` is the jitter, but regular: noise would show as a mesh.
fn brushed_steel(hit: Hit, p: vec3f, direction: vec3f, inWater: bool, turn: f32) -> vec3f {
  return surface_light(steel_surface(hit, p, direction, inWater, turn));
}

fn steel_surface(hit: Hit, p: vec3f, direction: vec3f, inWater: bool, turn: f32) -> Surface {
  let flat = steel_normal(hit.face, direction);
  let face = faces[hit.face];
  // Brushed along the longer side.
  let isWide = dot(face.u, face.u) >= dot(face.v, face.v);
  let lines = normalize(select(face.v, face.u, isWide));

  // The lines themselves: long and thin. They blur into the roughness where a pixel is wider than they are.
  let beside = cross(flat, lines);
  let place = vec2f(dot(p, lines), dot(p, beside));
  let pixel = distance(p, shot.eye) * 2.0 * shot.tanHalfHeight / shot.resolution.y;
  let fine = 1.0 - smooth_ramp(0.00015, 0.0004, pixel);
  let grain = noise(vec3f(place.x * 9.0, place.y * 900.0, f32(hit.face)));
  let broad = 1.0 - smooth_ramp(0.0008, 0.0025, pixel);
  let coarse = broad * noise(vec3f(place.x * 2.0, place.y * 160.0, f32(hit.face) + 50.0));

  var n = normalize(rounded_normal(p, flat) + beside * (0.05 * fine * grain + 0.02 * coarse));
  // Never turned away from the eye.
  n = normalize(n - direction * max(0.05 + dot(n, direction), 0.0));
  let across = normalize(cross(n, lines));
  // Wiped by hand many times, so it is not equally smooth everywhere.
  let roughness = BRUSHED * (1.0 + 0.35 * fbm(p * 5.0 + 20.0, 3));
  let finish = Finish(mat2x3f(cross(across, n), across), roughness, STEEL * (1.0 - SCATTERED));
  let start = p + flat * 2e-4;

  let sunny = direct_sun(start, flat, true);
  var color = SCATTERED * sunlit_steel(hit, sunny, inWater, true) * (1.0 + 0.10 * coarse);
  if (!inWater) {
    // The sun in the brushed lines (GGX with two roughnesses).
    let halfway = normalize(SUN - direction);
    let h = vec3f(halfway * finish.frame / roughness, dot(halfway, n));
    let shape = 1.0 / (PI * roughness.x * roughness.y * dot(h, h) * dot(h, h));
    let nl = max(dot(n, SUN), 0.0);
    color += finish.base * SUNLIGHT * min(shape * 0.25 / max(-dot(n, direction), 0.1), 6.0) * nl * step(1e-6, sunny);
  }
  return Surface(color, start, n, direction, finish, 16u, 2.8, turn, inWater);
}
