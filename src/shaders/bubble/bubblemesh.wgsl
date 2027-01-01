/*
 * Expand the small bubbles and their shared walls once for all views, including shadows and reflections.
 * The index buffers cover every slot, so unused vertices must collapse to zero when a bubble disappears.
 */

// Sizes and offsets match foammesh.ts.
const MAX_SMALL = 64u;
const MAX_WALLS = 128u;
const WALL_STEPS = 12u;
const WHOLE = 1000.0;

struct FoamInput {
  time: f32,
  count: u32,
  domeSize: u32,
  wallCount: u32,
  domes: array<vec4f, MAX_SMALL>, // x, z, radius, seed
  ranges: array<vec2u, MAX_SMALL>, // first cut and one past the last
  walls: array<vec2u, MAX_WALLS>, // dome and cut
  cuts: array<vec4f>, // direction, distance from the centre, border scale
}

// Arrays keep the nine floats tightly packed for FILM_LAYOUT in picture.ts.
struct Vertex {
  position: array<f32, 3>,
  normal: array<f32, 3>,
  thickness: f32,
  edge: f32,
  small: f32,
}

@group(0) @binding(0) var<storage, read> foamInput: FoamInput;
@group(0) @binding(1) var<storage, read> domeNormals: array<f32>;
@group(0) @binding(2) var<storage, read_write> foamVertices: array<Vertex>;

fn vertex(p: vec3f, n: vec3f, thickness: f32, edge: f32) -> Vertex {
  return Vertex(array(p.x, p.y, p.z), array(n.x, n.y, n.z), thickness, edge, 1.0);
}

fn domeVertex(index: u32, corner: u32) -> Vertex {
  if (index >= foamInput.count) {
    return Vertex();
  }
  let b = foamInput.domes[index];
  let i = 3u * corner;
  let n = vec3f(domeNormals[i], domeNormals[i + 1u], domeNormals[i + 2u]);
  let range = foamInput.ranges[index];
  var edge = WHOLE;
  for (var j = range.x; j < range.y; j++) {
    let cut = foamInput.cuts[j];
    edge = min(edge, (cut.z - dot(n.xz, cut.xy) * b.z) * cut.w);
  }
  // Drained thin at the top, with slow swirls.
  let turn = b.w * 40.0;
  let swirl =
    sin(3.0 * n.x + turn + 0.35 * foamInput.time) * cos(2.6 * n.z - turn) + 0.5 * sin(5.0 * (n.x - n.z) + 2.0 * turn);
  let thickness = 0.24 + 0.16 * b.w + 0.3 * (1.0 - n.y) + 0.06 * swirl;
  return vertex(vec3f(b.x, 0, b.y) + n * b.z, n, thickness, edge);
}

fn wallVertex(index: u32, corner: u32) -> Vertex {
  if (index >= foamInput.wallCount) {
    return Vertex();
  }
  let wall = foamInput.walls[index];
  let b = foamInput.domes[wall.x];
  let cut = foamInput.cuts[wall.y];
  let centre = b.xy + cut.xy * cut.z;
  var offset = vec2f(0);
  if (corner > 0u) {
    let angle = 3.14159265 * f32(corner - 1u) / f32(WALL_STEPS);
    offset = sqrt(max(0.0, b.z * b.z - cut.z * cut.z)) * vec2f(cos(angle), sin(angle));
  }
  let xz = centre + vec2f(-cut.y, cut.x) * offset.x;
  return vertex(vec3f(xz.x, offset.y, xz.y), vec3f(cut.x, 0, cut.y), 0.3 + 0.2 * b.w, WHOLE);
}

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let size = foamInput.domeSize;
  let start = MAX_SMALL * size;
  if (i < start) {
    foamVertices[i] = domeVertex(i / size, i % size);
  } else if (i < start + MAX_WALLS * (WALL_STEPS + 2u)) {
    let j = i - start;
    foamVertices[i] = wallVertex(j / (WALL_STEPS + 2u), j % (WALL_STEPS + 2u));
  }
}
