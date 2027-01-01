/*
 * The picture of the basin demo. For every pixel it follows light backwards: through the water, where each surface
 * bends it and mirrors a part, until it ends on steel, on the ground or in the surroundings.
 *
 * Water defaults to clear. Tint and scattering accumulate along submerged rays.
 * Foam comes on top in basinfoam.wgsl.
 */

/// Bubbles under water (rising.wgsl). Stays empty without the tap.
@group(1) @binding(11) var risingTexture: texture_2d<f32>;

/// Water surfaces that a ray may cross.
const MOST_CROSSINGS = 8;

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
