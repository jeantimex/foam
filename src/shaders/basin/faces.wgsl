/*
 * What the renderer of the basin knows about the picture and about the steel, and how rays hit the steel.
 * Everything here is in scene coordinates (sink.wgsl).
 */

/// The camera and a few numbers for this picture. Filled by picture.ts.
struct Shot {
  eye: vec3f,
  /// Tangent of half the vertical field of view.
  tanHalfHeight: f32,
  right: vec3f,
  /// Width of the picture divided by its height.
  aspect: f32,
  up: vec3f,
  /// Distance between two photons in metres (photons.wgsl).
  photonSpacing: f32,
  forward: vec3f,
  /// Rays per pixel.
  samples: u32,
  /// Picture size in pixels.
  resolution: vec2f,
  /// Photons along both sides of the sunlit window.
  photonGrid: vec2u,
  /// Number of faces, and how many of them belong to the basin. The rest is the chute.
  faceCount: u32,
  basinFaceCount: u32,
  /// Number of passes that bounce.wgsl has made.
  bouncePass: u32,
  mode: u32,
  split: f32,
  splitSlope: f32,
  foamCover: f32,
}

fn shot_mode_at(pixel: vec2f) -> u32 {
  let divider = shot.split + (0.5 * shot.resolution.y - pixel.y) * shot.splitSlope;
  return select(shot.mode, 0u, pixel.x < divider);
}

/// A flat rectangle of steel: one corner and two edges.
struct Face {
  corner: vec3f,
  area: f32,
  normal: vec3f,
  u: vec3f,
  v: vec3f,
}

@group(1) @binding(0) var<uniform> shot: Shot;
@group(1) @binding(1) var<storage, read> faces: array<Face>;

/// "Nothing there" as a distance.
const FAR = 1e6;
const PI = 3.14159265;

/// Edge of a face's tile in the map of light from all around (bounce.wgsl), and in the map of sunlight through water
/// (photons.wgsl).
const BOUNCE_TILE = 48u;
const PHOTON_TILE = 256u;

/// Where a ray meets the steel.
struct Hit {
  distance: f32,
  face: u32,
  /// Place on the face, 0 to 1 along both edges.
  uv: vec2f,
}

/// Where a ray passes through a box: distances of entry and exit. It misses if the first is larger.
fn box_range(origin: vec3f, inverse: vec3f, low: vec3f, high: vec3f) -> vec2f {
  let a = (low - origin) * inverse;
  let b = (high - origin) * inverse;
  let near = min(a, b);
  let far = max(a, b);
  return vec2f(max(near.x, max(near.y, near.z)), min(far.x, min(far.y, far.z)));
}

/// 1 / direction without infinities.
fn inverse_of(direction: vec3f) -> vec3f {
  return 1.0 / select(direction, vec3f(1e-7), abs(direction) < vec3f(1e-7));
}

/// The nearest steel along a ray, up to `farthest`.
fn hit_steel(origin: vec3f, direction: vec3f, farthest: f32) -> Hit {
  var hit = Hit(farthest, 0u, vec2f(0));
  let inverse = inverse_of(direction);
  for (var part = 0u; part < 2u; part++) {
    let isChute = part == 1u;
    if (isChute && params.outlet.w > 0.0) {
      break;
    }
    let low = select(vec3f(-0.624, -0.601, -0.181), vec3f(-2.58, -0.252, 0.18), isChute);
    let high = select(vec3f(0.577, 0.601, 0.181), vec3f(-0.42, 0.252, 0.9), isChute);
    let range = box_range(origin, inverse, low, high);
    if (range.x > range.y || range.y < 0.0 || range.x > hit.distance) {
      continue;
    }
    let first = select(0u, shot.basinFaceCount, isChute);
    let last = select(shot.basinFaceCount, shot.faceCount, isChute);
    for (var i = first; i < last; i++) {
      let face = faces[i];
      let distance = dot(face.corner - origin, face.normal) / dot(direction, face.normal);
      // Written so that a ray parallel to the face, which gives infinity or nothing at all, is a miss.
      if (!(distance > 1e-4 && distance < hit.distance)) {
        continue;
      }
      let place = origin + direction * distance - face.corner;
      let uv = vec2f(dot(place, face.u) / dot(face.u, face.u), dot(place, face.v) / dot(face.v, face.v));
      if (any(uv < vec2f(0)) || any(uv > vec2f(1))) {
        continue;
      }
      // The ends of the chute, the last two faces, have the shape of a U.
      if (isChute && i + 2u >= shot.faceCount && uv.y > 0.3965 && abs(uv.x - 0.5) < 0.3894) {
        continue;
      }
      hit = Hit(distance, i, uv);
    }
  }
  return hit;
}

/// Distance along a ray to the ground.
fn hit_ground(origin: vec3f, direction: vec3f) -> f32 {
  return select(FAR, (GROUND - origin.z) / direction.z, direction.z < -1e-5 && origin.z > GROUND);
}
