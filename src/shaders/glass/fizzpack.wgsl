/*
 * Foam in the glass: finds out how far each bubble must move so that it does not overlap others, and how many it touches. Bubbles
 * that nearly touch are drawn together a little, because the water between them pulls (the "Cheerios effect").
 *
 * When:   every step, but only if foam is on, before the bubbles move. Then fizz.wgsl lets those at the surface follow.
 */
@group(0) @binding(1) var<storage, read> fizz: array<Fizz>;
@group(0) @binding(2) var<storage, read> fizzFirst: array<u32>;
@group(0) @binding(4) var<storage, read> fizzCells: array<vec2u>;
/// xyz: the way to go in metres. w: number of neighbours.
@group(0) @binding(3) var<storage, read_write> fizzRoom: array<vec4f>;

/// Gap across which bubbles still pull each other, as a share of the smaller radius.
const PULLS = 0.35;

@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let slot = list_index(id);
  if (slot >= arrayLength(&fizz)) {
    return;
  }
  let bubble = fizz[slot];
  if (bubble.radius <= 0.0) {
    fizzRoom[slot] = vec4f(0);
    return;
  }
  let reach = bubble.radius * FIZZ_REACH;
  let low = max(vec3i(floor((bubble.position - reach) / FIZZ_CELL)), vec3i(0));
  let high = min(vec3i(floor((bubble.position + reach) / FIZZ_CELL)), FIZZ_GRID - 1);
  var way = vec3f(0);
  var neighbours = 0.0;
  for (var z = low.z; z <= high.z; z++) {
    for (var y = low.y; y <= high.y; y++) {
      for (var x = low.x; x <= high.x; x++) {
        let cell = vec3i(x, y, z);
        var next = fizzFirst[fizz_cell(cell)];
        while (next != 0u) {
          let entry = fizzCells[next];
          next = entry.y;
          let other = fizz[entry.x];
          let offset = bubble.position - other.position;
          let apart = max(length(offset), 1e-6);
          let overlap = bubble.radius + other.radius - apart;
          if (entry.x == slot || overlap < -PULLS * min(bubble.radius, other.radius)) {
            continue;
          }
          // Both may be in several cells. Count them only in the one where they touch.
          let touch = bubble.position - offset * (bubble.radius / (bubble.radius + other.radius));
          if (any(vec3i(floor(touch / FIZZ_CELL)) != cell)) {
            continue;
          }
          neighbours += 1.0;
          way += offset / apart * yielding(bubble.radius, other.radius) * select(0.15, 1.0, overlap > 0.0) * overlap;
        }
      }
    }
  }
  fizzRoom[slot] = vec4f(way, neighbours);
}
