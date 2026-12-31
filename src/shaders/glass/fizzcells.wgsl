/*
 * Sorts the tiny bubbles into a coarse grid, so that a ray through the water only looks at those on its way. A bubble is
 * entered in every cell it touches.
 */
struct Fizz {
  position: vec3f,
  radius: f32,
  velocity: vec3f,
  life: f32,
}

@group(0) @binding(1) var<storage, read> fizz: array<Fizz>;
/// Per cell the number of bubbles, then their slots. Zeroed before.
@group(0) @binding(2) var<storage, read_write> fizzCells: array<atomic<u32>>;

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
        let start = fizz_cell(cell);
        let n = atomicAdd(&fizzCells[start], 1u);
        if (n < FIZZ_ROOM) {
          atomicStore(&fizzCells[start + 1u + n], slot);
        }
      }
    }
  }
}
