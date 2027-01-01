/*
 * Where light comes from: the surroundings, which are a photograph of a room, and the sun, which shines in
 * through its window.
 */

/// Direction towards the sun.
const SUN = vec3f(0.19968, 0.84865, 0.48982);
/// Its light on a surface that faces it.
const SUNLIGHT = 2.6 * vec3f(1.0, 0.9204, 0.8288);
/// Share of the light that stainless steel throws back.
const STEEL = vec3f(0.62, 0.62, 0.61);

/// Two unit vectors that form a right angle with n and with each other.
fn tangents(n: vec3f) -> mat2x3f {
  let side = select(vec3f(1, 0, 0), vec3f(0, 0, 1), abs(n.z) < 0.9);
  let u = normalize(cross(side, n));
  return mat2x3f(u, cross(n, u));
}

// ---- Gloss ----

/// Share of light that steel and ground mirror when seen from straight above.
const GLOSS = 0.0337;
const GROUND_ROUGHNESS = 0.5;

/// How strongly a rough surface mirrors a light from one direction (GGX), times the cosine of that light.
fn highlight(n: vec3f, toEye: vec3f, toLight: vec3f, roughness: f32) -> f32 {
  let halfway = normalize(toEye + toLight);
  let nl = max(dot(n, toLight), 0.0);
  let nv = max(dot(n, toEye), 1e-3);
  let nh = max(dot(n, halfway), 0.0);
  let a2 = pow(roughness, 4.0);
  let spread = nh * nh * (a2 - 1.0) + 1.0;
  let shape = a2 / (PI * spread * spread);
  let masking = 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2) + 1e-5);
  // Rounding can make the cosine a little larger than 1, and a negative number has no power.
  let fresnel = GLOSS + (1.0 - GLOSS) * pow(1.0 - clamp(dot(halfway, toLight), 0.0, 1.0), 5.0);
  return shape * masking * fresnel * nl;
}

fn sun_blocked(p: vec3f) -> bool {
  return hit_steel(p, SUN, FAR).distance < FAR || fixture_distance(p, SUN, FAR) < FAR;
}

/// The sun, mirrored by the ground. `sunny` is 1 where the sun shines and 0 in the shadow.
fn ground_sun(direction: vec3f, sunny: f32) -> vec3f {
  return sunny * SUNLIGHT * highlight(vec3f(0, 0, 1), -direction, SUN, GROUND_ROUGHNESS);
}

/// Mean light of the room on a level surface.
fn sky_light() -> vec3f {
  // In the smallest picture but one, the upper row is everything above the horizon.
  let level = f32(textureNumLevels(environmentTexture) - 2u);
  return PI * textureSampleLevel(environmentTexture, wrapSampler, vec2f(0.5, 0.25), level).rgb;
}

/// Light on the ground from all sides. Close to the sink a part of it is hidden.
fn ground_light(p: vec3f, sunny: f32) -> vec3f {
  var open = 1.0;
  for (var i = 0; i < 4; i++) {
    let height = 0.05 * exp2(f32(i) * 1.1);
    open -= 0.24 * clamp(1.0 - sink_distance(p + vec3f(0, 0, height)) / height, 0.0, 1.0);
  }
  if (params.outlet.w > 0.0) {
    let base = params.outlet.xy + vec2f(0, 0.59);
    open *= 0.42 + 0.58 * smoothstep(0.09, 0.20, distance(p.xy, base));
  }
  return sky_light() * open + SUNLIGHT * SUN.z * sunny;
}

/// The ground as other things see it: without steel mirrored in it.
fn ground_glow(p: vec3f, direction: vec3f) -> vec3f {
  // Mean share of light that a surface of this roughness mirrors at this angle, after Karis 2014.
  let steepness = max(-direction.z, 0.0);
  let r = GROUND_ROUGHNESS * vec4f(-1, -0.0275, -0.572, 0.022) + vec4f(1, 0.0425, 1.04, -0.04);
  let a = min(r.x * r.x, exp2(-9.28 * steepness)) * r.x + r.y;
  let share = GLOSS * (-1.04 * a + r.z) + 1.04 * a + r.w;
  let start = p + vec3f(0, 0, 2e-4);
  let sunny = select(1.0, 0.0, sun_blocked(start));
  let matt = boards(p, 3.0) * ground_light(p, sunny) / PI;
  return matt + share * surroundings(direction * vec3f(1, 1, -1), 5.0) + ground_sun(direction, sunny);
}
