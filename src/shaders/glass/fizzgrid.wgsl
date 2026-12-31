/// The coarse grid of tiny bubbles: edge of a cell in metres, cells along each axis, and bubbles that fit into one. The same as in
/// glass/pour.ts.
const FIZZ_CELL = 0.02;
const FIZZ_GRID = vec3i(56, 46, 64);
const FIZZ_ROOM = 7u;
/// A bubble is drawn a little wider than it is, for a soft edge.
const FIZZ_REACH = 1.4;

fn fizz_cell(cell: vec3i) -> u32 {
  return u32((cell.z * FIZZ_GRID.y + cell.y) * FIZZ_GRID.x + cell.x) * (FIZZ_ROOM + 1u);
}
