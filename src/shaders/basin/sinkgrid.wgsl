/*
 * Writes the distance to the steel and the floor onto the solver grid. Runs once at the start. solidface.wgsl then works out how
 * much of every cell face is open.
 */

/// Output: signed distance in metres at the lower corner of every cell, negative inside the steel and the floor.
@group(0) @binding(1) var<storage, read_write> solidIn: array<f32>;

@compute @workgroup_size(4, 4, 8)
fn main(@builtin(global_invocation_id) cell: vec3u) {
  if (all(cell < params.gridSize)) {
    let p = vec3f(cell) * params.dx + TANK_ORIGIN;
    solidIn[cell_index(cell)] = min(sink_distance(p), p.z - GROUND);
  }
}
