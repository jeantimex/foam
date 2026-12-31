/*
 * Sorts the tiny bubbles into a coarse grid, so that a ray through the water only looks at those on its way. A bubble is
 * entered in every cell it touches.
 */
@group(0) @binding(1) var<storage, read> fizz: array<Fizz>;
/// How many entries there are, then per cell the first of its entries (fizzgrid.wgsl). Zeroed before.
@group(0) @binding(2) var<storage, read_write> fizzFirst: array<atomic<u32>>;
@group(0) @binding(3) var<storage, read_write> fizzCells: array<vec2u>;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let slot = list_index(id);
  if (slot >= arrayLength(&fizz) || fizz[slot].radius <= 0.0) {
    return;
  }
  let bubble = fizz[slot];
  let reach = bubble.radius * FIZZ_REACH;
  let low = vec3i(floor((bubble.position - reach) / FIZZ_CELL));
  let high = vec3i(floor((bubble.position + reach) / FIZZ_CELL));
  for (var z = low.z; z <= high.z; z++) {
    for (var y = low.y; y <= high.y; y++) {
      for (var x = low.x; x <= high.x; x++) {
        let cell = vec3i(x, y, z);
        if (any(cell < vec3i(0)) || any(cell >= FIZZ_GRID)) {
          continue;
        }
        let entry = atomicAdd(&fizzFirst[0], 1u) + 1u;
        if (entry < arrayLength(&fizzCells)) {
          fizzCells[entry] = vec2u(slot, atomicExchange(&fizzFirst[fizz_cell(cell)], entry));
        }
      }
    }
  }
}
