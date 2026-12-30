/*
 * Grid velocities before the pressure solve: momentum / mass, then gravity and stirring. Runs after p2g.wgsl.
 *
 * It keeps a copy of the velocities as they were. transfer.wgsl needs to know how much the step has changed them.
 */

/// Sums from p2g.wgsl: per cell 3 masses, then 3 momenta, in fixed point. Both have the same scale, so it cancels.
@group(0) @binding(1) var<storage, read> gridSums: array<i32>;
/// Output. xyz: velocity on the cell's lower faces, m/s. w: validity bits, see project.wgsl.
@group(0) @binding(2) var<storage, read_write> gridVelocity: array<vec4f>;
/// Output: the same before any force.
@group(0) @binding(3) var<storage, read_write> velocityBefore: array<vec4f>;

@compute @workgroup_size(4, 4, 8)
fn main(@builtin(workgroup_id) workgroup: vec3u, @builtin(local_invocation_id) local: vec3u) {
  let cell = tile_cell(workgroup, local);
  if (any(cell >= params.gridSize)) {
    return;
  }

  // Faces with next to no mass are left out: dividing by it would only amplify rounding errors.
  let index = cell_index(cell);
  let mass = vec3f(vec3i(gridSums[index * 6u], gridSums[index * 6u + 1u], gridSums[index * 6u + 2u]));
  let momentum = vec3f(vec3i(gridSums[index * 6u + 3u], gridSums[index * 6u + 4u], gridSums[index * 6u + 5u]));
  let touched = mass > vec3f(8.0);
  var v = select(vec3f(0), momentum / max(mass, vec3f(1)), touched);
  let bits = f32(u32(touched.x) + 2u * u32(touched.y) + 4u * u32(touched.z));
  velocityBefore[index] = vec4f(v, bits);

  if (touched.z) {
    v.z -= 9.81 * params.dt;
  }

  // Stirring with the pointer: blend towards its velocity, with a Gaussian falloff around it.
  if (params.push.w > 0.0) {
    let offset = (vec3f(cell) + 0.5) * params.dx - params.pointer.xyz;
    let strength = params.push.w * exp(-dot(offset, offset) / (params.pointer.w * params.pointer.w));
    v = select(v, mix(v, params.push.xyz, min(strength, 1.0)), touched);
  }
  gridVelocity[index] = vec4f(v, bits);
}
