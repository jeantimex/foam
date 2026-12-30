/*
 * Step 3 of 3 of preparing the rock for the solver. Runs once, when a simulation is created.
 *
 * Cut cells: instead of calling a cell either rock or water, store which fraction of each cell face is open. Water
 * then flows along a sloping rock smoothly and does not climb a staircase of cells.
 */

/// Signed distance to the rock at the lower corner of every cell, metres, negative inside rock.
@group(0) @binding(1) var<storage, read> solidIn: array<f32>;
/// Output. xyz: open fraction, 0 to 1, of the cell's lower x, y and z face; w: open fraction of its volume.
@group(0) @binding(2) var<storage, read_write> openFractions: array<vec4f>;

/// Distance at a grid point. Points beyond the upper end of the grid take the value at its edge.
fn distance_at(point: vec3u) -> f32 {
  let inside = min(point, params.gridSize - 1u);
  return solidIn[cell_index(inside)];
}

/// Open fraction of an edge whose ends are at distances a and b from the rock. The distance is taken to change
/// linearly in between, so it crosses zero at a known point.
fn open_edge_share(a: f32, b: f32) -> f32 {
  if (a >= 0.0 && b >= 0.0) {
    return 1.0;
  }
  if (a < 0.0 && b < 0.0) {
    return 0.0;
  }
  return max(a, b) / abs(a - b);
}

/// Open fraction of a square face with corners a, b, c, d in order around it: the mean over its four edges, a cheap
/// and close estimate of the open area. Slivers below 6 % count as closed, because they make the pressure system
/// badly conditioned and let hardly any water through.
fn open_face_share(a: f32, b: f32, c: f32, d: f32) -> f32 {
  let open = 0.25 * (open_edge_share(a, b) + open_edge_share(b, c) + open_edge_share(c, d) + open_edge_share(d, a));
  return select(open, 0.0, open < 0.06);
}

/// Open fraction of the volume of a cell. It follows from how far the rock surface is from the centre, relative to half
/// a cell either way.
fn open_volume(cell: vec3u) -> f32 {
  var sum = 0.0;
  for (var i = 0u; i < 8u; i++) {
    sum += distance_at(cell + vec3u(i & 1u, (i >> 1u) & 1u, i >> 2u));
  }
  return smooth_ramp(-0.5, 0.5, sum / 8.0 / params.dx);
}

/// True for a cell where rock leaves so thin a gap that no particle fits in: g2p.wgsl keeps them 0.12 cells away from
/// it. Such a cell must count as rock. It would always be empty, and the solver would take it for air: a drain at the
/// bottom of the sea, into which water pours until thousands of particles are packed above it and shoot up as a column.
fn is_sliver(cell: vec3u) -> bool {
  return open_volume(cell) < 0.04;
}

/// Work out the three lower faces and the volume of one cell from the distances at its eight corners.
@compute @workgroup_size(4, 4, 8)
fn faces(@builtin(global_invocation_id) cell: vec3u) {
  if (any(cell >= params.gridSize)) {
    return;
  }

  let stepX = vec3u(1, 0, 0);
  let stepY = vec3u(0, 1, 0);
  let stepZ = vec3u(0, 0, 1);

  // Corners are named by the axes along which they are one step away from the lower corner.
  let corner = distance_at(cell);
  let cornerX = distance_at(cell + stepX);
  let cornerY = distance_at(cell + stepY);
  let cornerZ = distance_at(cell + stepZ);
  let cornerXY = distance_at(cell + stepX + stepY);
  let cornerYZ = distance_at(cell + stepY + stepZ);
  let cornerXZ = distance_at(cell + stepX + stepZ);

  var open =
    vec3f(
      open_face_share(corner, cornerY, cornerYZ, cornerZ),
      open_face_share(corner, cornerX, cornerXZ, cornerZ),
      open_face_share(corner, cornerX, cornerXY, cornerY),
    );

  // Nothing flows into or out of a sliver. Each face lies between this cell and the one below it along the axis.
  if (is_sliver(cell)) {
    open = vec3f(0);
  }
  for (var axis = 0u; axis < 3u; axis++) {
    var step = vec3u(0);
    step[axis] = 1u;
    if (cell[axis] > 0u && is_sliver(cell - step)) {
      open[axis] = 0.0;
    }
  }
  openFractions[cell_index(cell)] = vec4f(open, open_volume(cell));
}
