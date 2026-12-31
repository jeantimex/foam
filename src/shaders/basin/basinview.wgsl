/*
 * The picture of the basin demo. For every pixel it follows light backwards: through the water, where each surface
 * bends it and mirrors a part, until it ends on steel, on the ground or in the surroundings.
 *
 * Water defaults to clear. Tint and scattering accumulate along submerged rays.
 * Foam comes on top in basinfoam.wgsl.
 */

/// Light from all around on the steel (bounce.wgsl).
@group(1) @binding(6) var<storage, read> bounceSums: array<vec4f>;
/// Sunlight on the steel that came through water (photons.wgsl).
@group(1) @binding(7) var<storage, read> photonSums: array<u32>;
/// Bubbles under water (rising.wgsl). Stays empty without the tap.
@group(1) @binding(11) var risingTexture: texture_2d<f32>;

/// Water surfaces that a ray may cross.
const MOST_CROSSINGS = 8;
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

/// Sunlight on a surface that is not in the shadow of steel. Water in the way counts as shadow, because its light is
/// in the photon map.
fn direct_sun(p: vec3f, n: vec3f, checkWater: bool) -> f32 {
  let sunny = dot(n, SUN);
  if (sunny <= 0.0 || sun_blocked(p)) {
    return 0.0;
  }
  if (checkWater && (water_density(p) > WATER_EDGE || hit_water(p, SUN, FAR, false, 0.0) < FAR)) {
    return 0.0;
  }
  return sunny;
}

/// Light of steel that is as rough as can be. Where steel is seen in other steel or in water, nobody can tell.
fn matt_steel(hit: Hit, p: vec3f, n: vec3f, inWater: bool, careful: bool) -> vec3f {
  var light = bounced_light(hit.face, hit.uv) + SUNLIGHT * direct_sun(p + n * 2e-4, n, careful);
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

/// What a surface mirrors, as the mean of a few directions. `jitter` turns them, by up to one full turn for 1.
fn gloss(
  p: vec3f,
  n: vec3f,
  direction: vec3f,
  finish: Finish,
  count: u32,
  blur: f32,
  jitter: f32,
  inWater: bool,
) -> vec3f {
  let toEye = -direction;
  let a = finish.roughness;
  let local = vec3f(toEye * finish.frame, max(dot(toEye, n), 1e-3));
  // Pick facets that the eye can see, in proportion to how much of them it sees (Dupuy and Benyoub 2023).
  let stretched = normalize(vec3f(a * local.xy, local.z));
  var sum = vec3f(0);
  for (var i = 0u; i < count; i++) {
    let angle = 2.0 * PI * fract(jitter + f32(i) * 0.618034);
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
  return sum / f32(count);
}

/// The wooden floor, seen directly.
fn ground(p: vec3f, direction: vec3f, jitter: f32) -> vec3f {
  let n = vec3f(0, 0, 1);
  let start = p + n * 2e-4;
  let pixel = distance(p, shot.eye) * 2.0 * shot.tanHalfHeight / shot.resolution.y / max(-direction.z, 0.1);
  let wood = boards(p, max(log2(pixel / WOOD_SIZE * 1024.0), 0.0));
  let finish = Finish(tangents(n), vec2f(GROUND_ROUGHNESS * GROUND_ROUGHNESS), vec3f(GLOSS));
  return
    wood * ground_light(p) / PI
      + gloss(start, n, direction, finish, 24u, 4.0, 0.1 * jitter, false)
      + ground_sun(start, direction);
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

/// Steel as seen directly, through water or not. `turn` as in `gloss`, but regular: noise would show as a mesh.
fn brushed_steel(hit: Hit, p: vec3f, direction: vec3f, inWater: bool, turn: f32) -> vec3f {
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

  var color = SCATTERED * matt_steel(hit, p, flat, inWater, true) * (1.0 + 0.10 * coarse);
  color += gloss(start, n, direction, finish, 16u, 2.8, turn, inWater);
  if (!inWater) {
    // The sun in the brushed lines (GGX with two roughnesses).
    let halfway = normalize(SUN - direction);
    let h = vec3f(halfway * finish.frame / roughness, dot(halfway, n));
    let shape = 1.0 / (PI * roughness.x * roughness.y * dot(h, h) * dot(h, h));
    let nl = max(dot(n, SUN), 0.0);
    let sunny = step(1e-6, direct_sun(start, flat, true));
    color += finish.base * SUNLIGHT * min(shape * 0.25 / max(-dot(n, direction), 0.1), 6.0) * nl * sunny;
  }
  return color;
}

/// What the water mirrors, or what is seen past it: like the picture itself, but without more water.
/// Alpha marks the faucet so its silhouette can be brought out against the bright steel floor.
fn simple_scene(origin: vec3f, direction: vec3f) -> vec4f {
  let hit = hit_steel(origin, direction, FAR);
  let floorDistance = hit_ground(origin, direction);
  let mixer = fixture_distance(origin, direction, min(hit.distance, floorDistance));
  if (mixer < FAR) {
    return vec4f(reflected_fixture(origin, direction, mixer), 1.0);
  }
  if (hit.distance < floorDistance) {
    return
      vec4f(matt_steel(hit, origin + direction * hit.distance, steel_normal(hit.face, direction), false, false), 0.0);
  }
  if (floorDistance < FAR) {
    return vec4f(ground_glow(origin + direction * floorDistance, direction), 0.0);
  }
  return vec4f(surroundings(direction, 0.0), 0.0);
}

/// Everything seen along a ray from the eye. `turn` rotates the directions in which steel mirrors.
fn look(eye: vec3f, view: vec3f, jitter: f32, turn: f32) -> vec3f {
  var origin = eye;
  var direction = view;
  var inside = false;
  var share = vec3f(1);
  var color = vec3f(0);

  for (var i = 0; i < MOST_CROSSINGS; i++) {
    let hit = hit_steel(origin, direction, FAR);
    let floorDistance = hit_ground(origin, direction);
    let solid = min(hit.distance, floorDistance);
    let skipped = select(0.0, 0.5 * params.voxel, i > 0);
    let water = hit_water_before(origin, direction, hit, solid, inside, skipped);

    if (inside) {
      let path = min(water, solid);
      let cloud = milk(origin, direction, path, jitter);
      color += share * cloud.rgb;
      share *= cloud.a;
      let tint = waterControls.tint;
      if (waterControls.transparency < 1.0 || any(tint < vec3f(1))) {
        let transmission = pow(waterControls.transparency, max(path * 6.0, 0.0001));
        color += share * (1.0 - transmission) * tint * 0.32;
        share *= transmission * exp((tint - 1.0) * (path * 7.0));
      }
    }

    if (water >= solid) {
      if (solid >= FAR) {
        return color + share * surroundings(direction, 0.0);
      }
      let p = origin + direction * solid;
      if (floorDistance < hit.distance) {
        // Under a puddle it is seen as from above the water, a little darker, because it is wet.
        return
          color + share * select(ground(p, direction, jitter), 0.7 * ground(p, view, jitter), inside && view.z < 0.0);
      }
      color += share * brushed_steel(hit, p, direction, inside, turn);
      return color;
    }

    let p = origin + direction * water;
    var n = water_normal(p);
    if (i == 0 && params.outlet.w > 0.0 && distance(p.xy, params.outlet.xy) < 4.0 * params.outlet.w) {
      let level = p.z - params.jet.w - TANK_ORIGIN.z;
      let radial = distance(p.xy, params.outlet.xy) / params.outlet.w;
      let height = smoothstep(0.0, 0.055, level) * (1.0 - smoothstep(1.1, 1.6, radial));
      // Break up the specular reflection where the submerged plume meets
      // the surface. The volume follows the air particles when the tap stops.
      let size = vec3f(textureDimensions(volumeTexture)) * 2.0 * params.dx;
      let uv = (p - TANK_ORIGIN - vec3f(0, 0, params.dx)) / size;
      let density = textureSampleLevel(volumeTexture, linearSampler, uv, 0.0).r;
      let plume =
        saturate(shot.foamCover)
          * smoothstep(0.0, 0.5, density)
          * (1.0 - smoothstep(2.4, 4.0, radial))
          * (1.0 - height);
      let field = p * 135.0 + vec3f(0, 0, params.time * 9.0);
      let ripple = vec3f(noise(field), noise(field.yzx + 7.0), noise(field.zxy + 19.0));
      n = normalize(n + ripple * params.jet.x * (0.10 * height + 0.65 * plume));
      let bubbles = params.jet.x * (height * (0.38 + 0.12 * jitter) + plume * (0.16 + 0.2 * ripple.x));
      color += share * bubbles * mix(vec3f(0.55, 0.54, 0.52), vec3f(0.95, 0.92, 0.85), plume);
      share *= 1.0 - bubbles;
    }
    let bent = bend(direction, n, inside);
    if (!inside) {
      let out = reflect(direction, select(n, -n, dot(n, direction) > 0.0));
      var reflection = min(1.0, bent.mirrored * waterControls.reflections);
      if (any(share * reflection > vec3f(0.004))) {
        let scene = simple_scene(p + n * params.voxel, out);
        reflection += scene.a * (1.0 - reflection) * 0.16 * waterControls.reflections;
        color += share * reflection * scene.rgb;
      }
      share *= 1.0 - reflection;
    }
    origin = p;
    direction = bent.direction;
    inside = bent.inside;
  }
  return color + share * simple_scene(origin, direction).rgb;
}

@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  if (shot_mode_at(pixel.xy) != 0u) {
    return inspect_view(pixel);
  }
  if (params.outlet.w > 0.0) {
    let normal = textureLoad(normalTexture, vec2i(pixel.xy), 0);
    if (normal.w < 0.0) {
      let uv = pixel.xy / shot.resolution * vec2f(2, -2) + vec2f(-1, 1);
      let ray = normalize(shot.forward + shot.tanHalfHeight * (uv.x * shot.aspect * shot.right + uv.y * shot.up));
      let p = shot.eye + ray * textureLoad(depthTexture, vec2i(pixel.xy), 0).r;
      return vec4f(fixture_light(p, ray, normalize(normal.xyz)), 1.0);
    }
  }
  // Interleaved gradient noise: neighbouring pixels get values that are far apart.
  let random = fract(52.9829189 * fract(dot(floor(pixel.xy), vec2f(0.06711056, 0.00583715))));
  var sum = vec3f(0);
  for (var i = 0u; i < shot.samples; i++) {
    let offset = select(fract(f32(i) * vec2f(0.7548777, 0.5698403) + 0.25), vec2f(0.5), shot.samples == 1u);
    let place = (floor(pixel.xy) + offset) / shot.resolution * vec2f(2, -2) + vec2f(-1, 1);
    let direction =
      normalize(shot.forward + shot.tanHalfHeight * (place.x * shot.aspect * shot.right + place.y * shot.up));
    // A single glint must not outshine all other samples of its pixel.
    sum +=
      min(look(shot.eye, direction, fract(0.15 * random + f32(i) * 0.38), 0.31 * f32(i) + 0.004 * random), vec3f(12));
  }
  // Single bubbles under the tap. The surface above them keeps part of its reflection.
  let bubble = textureLoad(risingTexture, vec2i(pixel.xy), 0);
  let covered = 0.92 * (1.0 - exp(-1.2 * bubble.a)) * saturate(shot.foamCover);
  return vec4f(mix(sum / f32(shot.samples), bubble.rgb / max(bubble.a, 1e-4), covered), 1);
}
