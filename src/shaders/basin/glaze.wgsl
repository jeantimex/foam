/*
 * Turns the summed particle splats into a density between 0 (air) and 1 (water). Does for the basin what resolve.wgsl
 * does for the sea.
 *
 * When:   once per drawn frame, on listed blocks, after splat.wgsl and blocks.wgsl.
 * Input:  densitySums, fillLevels, solidDistance. Output: surfaceDensity, not yet smoothed.
 */

/// Sums of the splats as integers, 4096 = the peak of one particle (splat.wgsl).
@group(0) @binding(1) var<storage, read_write> densitySums: array<u32>;
/// Smoothed share of each solver cell that is filled with water.
@group(0) @binding(2) var<storage, read> fillLevels: array<f32>;
/// Distance to the steel at the nodes of the solver grid, metres; negative inside it.
@group(0) @binding(3) var<storage, read> solidDistance: array<f32>;
/// The result, one value per voxel, x fastest.
@group(0) @binding(4) var<storage, read_write> surfaceDensity: array<f32>;

/// Particles in each solver cell.
@group(0) @binding(5) var<storage, read> cellCounts: array<u32>;

/// Height of a thin puddle in cells. Surface tension gives puddles on a floor about the same height everywhere.
const PUDDLE_HEIGHT = 0.4;
/// How far around a point the water of a puddle is averaged, in cells.
const PUDDLE_REACH = 4.5;

/// How much more a particle counts when it is alone. A single one is smaller than a voxel and would not be seen at all.
const LONE_GAIN = 5.5;

/// Interpolate the fill level. `position` is in solver cells, counted from cell centres.
fn sample_fill(position: vec3f) -> f32 {
  let spot = grid_spot(position);
  let strides = cell_strides();
  let columns = spot.index + vec4u(0u, strides.x, strides.y, strides.y + strides.x);
  let above = columns + 1u;
  return
    trilinear(
      vec4f(fillLevels[columns.x], fillLevels[columns.y], fillLevels[columns.z], fillLevels[columns.w]),
      vec4f(fillLevels[above.x], fillLevels[above.y], fillLevels[above.z], fillLevels[above.w]),
      spot.fraction,
    );
}

/// Height of the water on the floor in cells, or 0 where it is dry. `position` is in solver cells.
///
/// A puddle is only one particle deep. Drawn like other water it would be a heap of beads, so its surface is made from
/// the mean amount of water around: flat, with a round rim.
fn puddle_height(position: vec3f) -> f32 {
  let floorCell = u32((GROUND - TANK_ORIGIN.z) * params.invDx);
  let first = vec2i(ceil(position.xy - 0.5 - PUDDLE_REACH));
  let last = vec2i(floor(position.xy - 0.5 + PUDDLE_REACH));
  var water = 0.0;
  var weights = 0.0;
  for (var y = max(first.y, 0); y <= min(last.y, i32(params.gridSize.y) - 1); y++) {
    for (var x = max(first.x, 0); x <= min(last.x, i32(params.gridSize.x) - 1); x++) {
      let index = cell_index(vec3u(vec2u(vec2i(x, y)), floorCell));
      // The basin stands on the floor. Its walls do not count as dry.
      if (solidDistance[index + 2u] < 0.0) {
        continue;
      }
      let offset = (vec2f(vec2i(x, y)) + 0.5 - position.xy) / PUDDLE_REACH;
      let near = max(1.0 - dot(offset, offset), 0.0);
      let particles =
        particle_count(cellCounts[index])
          + particle_count(cellCounts[index + 1u])
          + particle_count(cellCounts[index + 2u]);
      water += near * near * f32(particles) / PARTICLES_PER_CELL;
      weights += near * near;
    }
  }
  let amount = water / max(weights, 1e-3);
  return PUDDLE_HEIGHT * smooth_ramp(0.02, 0.13, amount) + 0.4 * max(amount - 0.7, 0.0);
}

@compute @workgroup_size(8, 8, 4)
fn main(@builtin(workgroup_id) workgroup: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let voxel = block_origin(workgroup) + local;
  if (any(voxel >= params.surfaceSize)) {
    return;
  }
  let index = (voxel.z * params.surfaceSize.y + voxel.y) * params.surfaceSize.x + voxel.x;

  // Undo the fixed point, then scale so that water at rest gives 1 (see resolve.wgsl). Leave zeros for the next frame.
  var density = f32(densitySums[index]) / 4096.0 / 9.97;
  densitySums[index] = 0u;

  let cellPosition = (vec3f(voxel) + 0.5) * 0.5;
  let fill = sample_fill(cellPosition - 0.5);
  if (density > 0.01) {
    density *= mix(LONE_GAIN, 1.0, smooth_ramp(0.02, 0.42, fill));
    // Next to a wall half the kernel is missing, because no particles are inside it.
    density /= max(smooth_ramp(-0.9, 0.9, sample_solid(cellPosition * params.dx) * params.invDx), 0.45);
  }

  // On the floor, a smooth film takes the place of single particles.
  let aboveFloor = cellPosition.z - (GROUND - TANK_ORIGIN.z) * params.invDx;
  if (aboveFloor < 3.0) {
    let height = puddle_height(cellPosition);
    density *= smooth_ramp(1.0, 2.2, aboveFloor - height);
    // Two voxels to a cell. The surface is where the density is 0.36, see WATER_EDGE in tankwater.wgsl.
    let film = select(0.0, 0.36 + 0.4 * (height - max(aboveFloor, -0.5)), height > 0.0);
    surfaceDensity[index] = clamp(max(density, film), 0.0, 1.0);
    return;
  }

  // Particles in full cells are not splatted, to save time. There the fill level says that this is water. It also closes
  // small gaps between particles, which would look like glass beads in the water.
  surfaceDensity[index] = clamp(max(density, smooth_ramp(0.55, 0.9, fill)), 0.0, 1.0);
}
