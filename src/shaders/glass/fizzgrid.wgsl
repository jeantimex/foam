/// The coarse grid of tiny bubbles: edge of a cell in metres and cells along each axis. The same as in glass/pour.ts.
///
/// Each cell has a list of the bubbles that touch it. An entry of a list is a vec2u: the slot of a bubble, and the number of the next
/// entry, where 0 is the end. Lists have no limit, so in a crowd no bubble is overlooked.
const FIZZ_CELL = 0.02;
const FIZZ_GRID = vec3i(56, 46, 64);
/// A bubble is drawn a little wider than it is, for a soft edge.
const FIZZ_REACH = 1.4;

/// Where `fizzFirst` has the first entry of a cell. Its very first number counts the entries.
fn fizz_cell(cell: vec3i) -> u32 {
  return u32((cell.z * FIZZ_GRID.y + cell.y) * FIZZ_GRID.x + cell.x) + 1u;
}
