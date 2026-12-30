/*
 * Light that reaches the steel from all around: from the surroundings, and from other steel. It is darker in
 * the corners of the basin, which see little of the room.
 *
 * Nothing of this changes, so it is worked out once, by following random paths. Each pass adds a few paths to every
 * texel, and the picture can already use the mean of those made so far. Direct sunlight has sharp shadows and is added
 * while shading.
 */

/// Sum of all paths and their number, one tile per face.
@group(0) @binding(1) var<storage, read_write> bounceSums: array<vec4f>;

const PATHS = 8u;
const BOUNCES = 5;

var<private> seed: u32;

fn random() -> f32 {
  seed = seed * 747796405u + 2891336453u;
  let word = ((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u;
  return f32(((word >> 22u) ^ word) >> 8u) / 16777216.0;
}

/// A random direction above a surface, more often steep than flat, just as light counts on a matt surface.
fn matt_direction(n: vec3f) -> vec3f {
  let angle = 2.0 * PI * random();
  let share = random();
  return normalize(tangents(n) * (sqrt(share) * vec2f(cos(angle), sin(angle))) + n * sqrt(1.0 - share));
}

/// The normal of a face on the side where the air is.
fn outward(face: Face, p: vec3f) -> vec3f {
  return select(-face.normal, face.normal, sink_distance(p + face.normal * 0.004) > 0.0);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let index = id.y * 65536u + id.x;
  let faceIndex = index / (BOUNCE_TILE * BOUNCE_TILE);
  if (faceIndex >= shot.faceCount) {
    return;
  }
  seed = index * 1973u + shot.bouncePass * 26699u + 1u;
  let texel = vec2u(index % BOUNCE_TILE, index / BOUNCE_TILE % BOUNCE_TILE);
  let start = faces[faceIndex];

  var sum = vec3f(0);
  for (var i = 0u; i < PATHS; i++) {
    let uv = (vec2f(texel) + vec2f(random(), random())) / f32(BOUNCE_TILE);
    var p = start.corner + start.u * uv.x + start.v * uv.y;
    var n = outward(start, p);
    var share = vec3f(1);
    for (var bounce = 0; bounce < BOUNCES; bounce++) {
      let direction = matt_direction(n);
      let origin = p + n * 1e-4;
      let hit = hit_steel(origin, direction, FAR);
      if (hit.distance >= FAR) {
        if (direction.z > 0.0) {
          sum += share * surroundings(direction, 3.0);
        } else if (origin.z > GROUND) {
          sum += share * ground_glow(origin + direction * hit_ground(origin, direction), direction);
        }
        break;
      }
      p = origin + direction * hit.distance;
      n = faces[hit.face].normal;
      n = select(n, -n, dot(n, direction) > 0.0);
      share *= STEEL;
      let sunny = dot(n, SUN);
      if (sunny > 0.0 && hit_steel(p + n * 1e-4, SUN, FAR).distance >= FAR) {
        sum += share * SUNLIGHT * sunny / PI;
      }
    }
  }
  bounceSums[index] += vec4f(sum, f32(PATHS));
}
