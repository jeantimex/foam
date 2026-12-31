/*
 * Writes the distance to the glass and the table onto the solver grid, once at the start. The wall is thinner than two cells,
 * so for the solver it is made thicker on the outside. Water that is spilled runs down a little off the glass.
 */
@group(0) @binding(1) var<storage, read_write> solidIn: array<f32>;

const EXTRA_WALL = 0.035;
/// Height of the rim.
const RIM = 1.15;

@compute @workgroup_size(4, 4, 8)
fn main(@builtin(global_invocation_id) cell: vec3u) {
  if (all(cell < params.gridSize)) {
    let p = vec3f(cell) * params.dx + TANK_ORIGIN;
    let glass = glass_at(p);
    let distance = max(max(glass.distance - EXTRA_WALL, glass.room), p.z - RIM);
    solidIn[cell_index(cell)] = min(distance, p.z - GROUND);
  }
}
