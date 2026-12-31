/*
 * Lets the drawn surface in the glass come to rest, as still.wgsl does in the basin: the calmer the water, the more its surface
 * is drawn towards the mean height around it. Here the room is round and wider in the middle, so heights are found from
 * above, and columns that run into the glass are left out of the mean.
 *
 * When:   once per drawn frame, after the smoothing passes: measure, blur_x, blur_y, flatten.
 */

/// Mean speeds in m/s at which the small dents are gone, and at which the surface is left alone.
const STILL = 0.24;
const LIVELY = 0.65;
/// Width of the blur in metres (standard deviation).
const BLUR = 0.11;
/// How fast the density falls across the surface, per voxel. About as in the smoothed water.
const SLOPE = 0.14;
/// The density at which the surface is drawn.
const EDGE = 0.27;
/// Most columns along one side.
const SIDE = 192u;
/// Radius of the inside of the glass at its widest, and heights between which the surface is looked for, in scene coordinates.
const ROOM_RADIUS = 0.372;
const ROOM_LOW = 0.26;
const ROOM_HIGH = 1.16;

struct Stillness {
  /// Sum of the squared speeds, in (cm/s)², and their number.
  motion: atomic<u32>,
  count: atomic<u32>,
  /// Two maps of the height in voxels, one after the other. Negative where there is none.
  heights: array<vec2f>,
}

@group(0) @binding(1) var<storage, read_write> surfaceDensity: array<f32>;
@group(0) @binding(2) var<storage, read> gridVelocity: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> stillness: Stillness;
@group(0) @binding(4) var<storage, read> solidDistance: array<f32>;

fn room_corner() -> vec2u {
  return vec2u(max((vec2f(-ROOM_RADIUS) - TANK_ORIGIN.xy) / params.voxel, vec2f(0)));
}

fn room_side() -> u32 {
  return min(u32(2.0 * ROOM_RADIUS / params.voxel) + 1u, SIDE);
}

fn voxel_index(voxel: vec3u) -> u32 {
  return (voxel.z * params.surfaceSize.y + voxel.y) * params.surfaceSize.x + voxel.x;
}

@compute @workgroup_size(8, 8)
fn measure(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(room_side()))) {
    return;
  }
  let column = room_corner() + id.xy;
  let top = u32((ROOM_HIGH - TANK_ORIGIN.z) / params.voxel);
  let bottom = u32((ROOM_LOW - TANK_ORIGIN.z) / params.voxel);
  var height = vec2f(0);
  var above = 0.0;
  for (var z = top; z > bottom; z--) {
    let density = surfaceDensity[voxel_index(vec3u(column, z))];
    if (density >= EDGE) {
      // Only columns with a little room around count.
      let place = (vec3f(vec2f(column), f32(z)) + 0.5) * params.voxel;
      if (sample_solid(place) > 1.2 * params.dx) {
        height = vec2f(f32(z) + (density - EDGE) / max(density - above, 1e-3), 1);
        let deep = vec3u(column, z - 5u);
        let velocity = gridVelocity[cell_index(deep / 2u)];
        if (u32(velocity.w) >= 56u) {
          let speed = min(length(velocity.xyz), 2.0) * 100.0;
          atomicAdd(&stillness.motion, u32(speed * speed));
          atomicAdd(&stillness.count, 1u);
        }
      }
      break;
    }
    above = density;
  }
  stillness.heights[id.y * SIDE + id.x] = height;
}

/// Weighted sums of the heights along one axis, and of the weights.
fn blur(column: vec2u, axis: vec2i, source: u32, goal: u32) {
  let side = i32(room_side());
  if (any(vec2i(column) >= vec2i(side))) {
    return;
  }
  let width = BLUR / params.voxel;
  let reach = i32(ceil(2.5 * width));
  var sum = vec2f(0);
  for (var i = -reach; i <= reach; i++) {
    let other = vec2i(column) + axis * i;
    if (any(other < vec2i(0)) || any(other >= vec2i(side))) {
      continue;
    }
    sum += exp(-0.5 * f32(i * i) / (width * width)) * stillness.heights[source + u32(other.y) * SIDE + u32(other.x)];
  }
  stillness.heights[goal + column.y * SIDE + column.x] = sum;
}

@compute @workgroup_size(8, 8)
fn blur_x(@builtin(global_invocation_id) id: vec3u) {
  blur(id.xy, vec2i(1, 0), 0u, SIDE * SIDE);
}

@compute @workgroup_size(8, 8)
fn blur_y(@builtin(global_invocation_id) id: vec3u) {
  blur(id.xy, vec2i(0, 1), SIDE * SIDE, 0u);
}

@compute @workgroup_size(8, 8)
fn flatten(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(room_side()))) {
    return;
  }
  let speed = sqrt(f32(atomicLoad(&stillness.motion)) / max(f32(atomicLoad(&stillness.count)), 1.0)) / 100.0;
  let lively = smooth_ramp(STILL, LIVELY, speed);
  let sums = stillness.heights[id.y * SIDE + id.x];
  if (lively >= 1.0 || sums.y < 1e-3) {
    return;
  }
  let height = sums.x / sums.y;
  let column = room_corner() + id.xy;
  for (var z = u32(max(height - 14.0, 0.0)); z < min(u32(height) + 15u, params.surfaceSize.z); z++) {
    let place = (vec3f(vec2f(column), f32(z)) + 0.5) * params.voxel;
    if (glass_at(place + TANK_ORIGIN).room < -0.002) {
      continue;
    }
    let index = voxel_index(vec3u(column, z));
    let level = clamp(EDGE + SLOPE * (height - f32(z)), 0.0, 1.0);
    surfaceDensity[index] = mix(level, surfaceDensity[index], lively);
  }
}
