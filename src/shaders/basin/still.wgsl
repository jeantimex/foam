/*
 * Lets the drawn surface of the basin come to rest.
 *
 * Water without motion is flat. Particles are not: they stop where they happen to be, a little denser here than there,
 * and the surface made from them keeps small dents for ever. So the calmer the water, the more its surface is drawn
 * towards the mean height around it. Waves as wide as the basin stay, and so does everything while the water is lively.
 *
 * When:   once per drawn frame, after the smoothing passes: measure, blur_x, blur_y, flatten.
 * Input:  surfaceDensity, gridVelocity. Output: surfaceDensity.
 */

/// The room inside the basin, in scene coordinates (sink.wgsl).
const ROOM_LOW = vec3f(-0.5544, -0.5307, -0.0957);
const ROOM_HIGH = vec3f(0.507, 0.5307, 0.18);

/// Mean speeds in m/s at which the small dents are gone, and at which the surface is left alone.
const STILL = 0.05;
const LIVELY = 0.22;
/// Width of the blur in metres (standard deviation).
const BLUR = 0.045;
/// How fast the density falls across the surface, per voxel. About as in the smoothed water.
const SLOPE = 0.14;
/// The density at which the surface is drawn, as in tankwater.wgsl.
const EDGE = 0.36;
/// Most columns along one side of the room.
const SIDE = 192u;

struct Stillness {
  /// Sum of the squared speeds, in (cm/s)², and their number.
  motion: atomic<u32>,
  count: atomic<u32>,
  /// Two maps of the height in voxels, one after the other.
  heights: array<f32>,
}

@group(0) @binding(1) var<storage, read_write> surfaceDensity: array<f32>;
@group(0) @binding(2) var<storage, read> gridVelocity: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> stillness: Stillness;

fn room_low() -> vec3u {
  return vec3u(ceil((ROOM_LOW - TANK_ORIGIN) / params.voxel - 0.5));
}

/// Columns and layers of voxels in the room.
fn room_size() -> vec3u {
  let size = vec3u(floor((ROOM_HIGH - TANK_ORIGIN) / params.voxel - 0.5)) - room_low() + 1u;
  return min(size, vec3u(SIDE, SIDE, 256u));
}

fn voxel_index(voxel: vec3u) -> u32 {
  return (voxel.z * params.surfaceSize.y + voxel.y) * params.surfaceSize.x + voxel.x;
}

/// Height of the water in every column, and how fast it moves just below the surface.
@compute @workgroup_size(8, 8)
fn measure(@builtin(global_invocation_id) column: vec3u) {
  let size = room_size();
  if (any(column.xy >= size.xy)) {
    return;
  }
  let low = room_low();
  var height = 0.0;
  for (var z = 0u; z < size.z; z++) {
    height += surfaceDensity[voxel_index(low + vec3u(column.xy, z))];
  }
  stillness.heights[column.y * SIDE + column.x] = height;

  let deep = vec3u(low.xy + column.xy, low.z + u32(max(height - 5.0, 0.0)));
  let velocity = gridVelocity[cell_index(deep / 2u)];
  if (height > 6.0 && u32(velocity.w) >= 56u) {
    let speed = min(length(velocity.xyz), 2.0) * 100.0;
    atomicAdd(&stillness.motion, u32(speed * speed));
    atomicAdd(&stillness.count, 1u);
  }
}

/// Mean height around a column along one axis. Reads one of the two maps and writes the other.
fn blur(column: vec2u, axis: vec2i, source: u32, goal: u32) {
  let size = vec2i(room_size().xy);
  if (any(vec2i(column) >= size)) {
    return;
  }
  let width = BLUR / params.voxel;
  let reach = i32(ceil(2.5 * width));
  var sum = 0.0;
  var weights = 0.0;
  for (var i = -reach; i <= reach; i++) {
    let other = vec2i(column) + axis * i;
    if (any(other < vec2i(0)) || any(other >= size)) {
      continue;
    }
    let weight = exp(-0.5 * f32(i * i) / (width * width));
    sum += weight * stillness.heights[source + u32(other.y) * SIDE + u32(other.x)];
    weights += weight;
  }
  stillness.heights[goal + column.y * SIDE + column.x] = sum / weights;
}

@compute @workgroup_size(8, 8)
fn blur_x(@builtin(global_invocation_id) column: vec3u) {
  blur(column.xy, vec2i(1, 0), 0u, SIDE * SIDE);
}

@compute @workgroup_size(8, 8)
fn blur_y(@builtin(global_invocation_id) column: vec3u) {
  blur(column.xy, vec2i(0, 1), SIDE * SIDE, 0u);
}

/// Draw the surface towards the mean height. The columns go on a little into the walls, so that the edge of the water
/// is level too.
@compute @workgroup_size(8, 8)
fn flatten(@builtin(global_invocation_id) id: vec3u) {
  let size = room_size();
  let place = vec2i(id.xy) - 3;
  if (any(place >= vec2i(size.xy) + 3)) {
    return;
  }
  let speed = sqrt(f32(atomicLoad(&stillness.motion)) / max(f32(atomicLoad(&stillness.count)), 1.0)) / 100.0;
  let lively = smooth_ramp(STILL, LIVELY, speed);
  let nearest = vec2u(clamp(place, vec2i(0), vec2i(size.xy) - 1));
  let height = stillness.heights[nearest.y * SIDE + nearest.x];
  // A thin layer has no waves to calm.
  if (height < 6.0) {
    return;
  }
  let low = room_low();
  let first = u32(max(height - 6.0, 0.0));
  // Small gaps between the particles deep in the water are not air. They would show as pale outlines.
  let solid = 1.0 - smooth_ramp(0.25, 0.7, speed);
  for (var z = 0u; z < first; z++) {
    let index = voxel_index(vec3u(vec2u(vec2i(low.xy) + place), low.z + z));
    surfaceDensity[index] = max(surfaceDensity[index], solid);
  }
  if (lively >= 1.0) {
    return;
  }
  for (var z = first; z < min(u32(height) + 7u, size.z); z++) {
    let index = voxel_index(vec3u(vec2u(vec2i(low.xy) + place), low.z + z));
    let level = clamp(EDGE + SLOPE * (height + 0.5 - f32(z)), 0.0, 1.0);
    surfaceDensity[index] = mix(level, surfaceDensity[index], lively);
  }
}
