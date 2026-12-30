/*
 * Mesh view: water and rock as triangles at the resolution of the solver's grid.
 *
 * Nothing here is stored as triangles, so this works out, for each pixel, the ones the surface would have. Every cell
 * of the grid is split into six tetrahedra. Inside a tetrahedron the field between its four corners is linear, so the
 * surface through it is a flat face, and faces meet where the dividing planes cross. This is the mesh that the
 * marching tetrahedra algorithm would build. Colours and line widths were tuned by eye.
 */

// Alpha carries edge coverage so a surface layer can reuse the same triangles.
fn wireframe(position: vec3f, normal: vec3f, ray: vec3f, pixelWidth: f32, isWater: bool) -> vec4f {
  // Position in units of solver cells, the cell it lies in, and the fractions within that cell.
  let cellSize = params.dx;
  var gridPosition = position / cellSize;
  let cell = floor(gridPosition);
  let f = gridPosition - cell;

  // ---- The tetrahedron around the point ----

  // Walk from the lower to the upper corner of the cell, one axis at a time, along the largest fraction first and the
  // smallest last. The four corners passed on the way span the tetrahedron that contains the point.
  var firstAxis = vec3f(1, 0, 0);
  if (f.y > f.x && f.y >= f.z) {
    firstAxis = vec3f(0, 1, 0);
  } else if (f.z > f.x && f.z > f.y) {
    firstAxis = vec3f(0, 0, 1);
  }
  var lastAxis = vec3f(0, 0, 1);
  if (f.x < f.y && f.x < f.z) {
    lastAxis = vec3f(1, 0, 0);
  } else if (f.y <= f.x && f.y < f.z) {
    lastAxis = vec3f(0, 1, 0);
  }

  // With equal fractions both tests can pick the same axis. Any other one will do as the last.
  if (all(firstAxis == lastAxis)) {
    lastAxis = firstAxis.yzx;
  }
  let middleAxis = vec3f(1) - firstAxis - lastAxis;

  // ---- The flat face inside it ----

  // The field at the four corners. Its change along each axis is the gradient of the linear field.
  let value0 = mesh_field(cell * cellSize, isWater);
  let value1 = mesh_field((cell + firstAxis) * cellSize, isWater);
  let value2 = mesh_field((cell + firstAxis + middleAxis) * cellSize, isWater);
  let value3 = mesh_field((cell + 1.0) * cellSize, isWater);
  let gradient = firstAxis * (value1 - value0) + middleAxis * (value2 - value1) + lastAxis * (value3 - value2);
  var faceNormal = normal;
  if (dot(gradient, gradient) > 1e-12) {
    faceNormal = normalize(gradient);
  }

  // A face can point slightly away from the eye although its pixel is visible. Tilt it back, so that it can be
  // shaded.
  if (dot(faceNormal, ray) > 0.0) {
    faceNormal = normalize(faceNormal - ray * (dot(faceNormal, ray) + 0.02));
  }

  // The drawn surface is smoother or rougher than the face. Slide the point onto the face, by at most 0.6 cells, so
  // that the edges come out straight.
  let planeOffset = (value0 + dot(gradient, f)) / max(dot(gradient, gradient), 1e-12);
  gridPosition -= clamp(planeOffset * length(gradient), -0.6, 0.6) * gradient / max(length(gradient), 1e-6);

  // ---- The lines ----

  // Size of a pixel on the face, in cells. Faces seen at a flat angle are foreshortened, with a limit.
  let pixelInCells = pixelWidth / max(-dot(faceNormal, ray), 0.3) / cellSize;

  // An edge is where the face meets one of the planes that divide space: x, y or z at a whole number (borders of
  // cells), or x - y, y - z or x - z at a whole number (borders of tetrahedra). Find the nearest, measured along the
  // face.
  var edgeDistance = 1e3;
  let e = vec3f(1, -1, 0);
  let planes = array<vec3f, 6>(e.xzz, e.zxz, e.zzx, e.xyz, e.zxy, e.xzy);
  for (var i = 0; i < 6; i++) {
    let plane = planes[i];
    let coordinate = dot(gridPosition, plane);
    let slope = length(plane - faceNormal * dot(plane, faceNormal));
    edgeDistance = min(edgeDistance, abs(coordinate - round(coordinate)) / max(slope, 0.08));
  }

  // Lines a little over a pixel wide with soft edges. They fade out where cells shrink to a few pixels, because they
  // would merge into a solid colour there.
  let line = (1.0 - smooth_ramp(0.0, 0.62, edgeDistance / pixelInCells)) * smooth_ramp(0.34, 0.08, pixelInCells);

  // ---- Colour ----

  // Light from above plus a lamp at the upper left, as in the Clay view. Brown for rock, teal for water.
  let light = 0.35 + 0.25 * faceNormal.z + 0.55 * max(dot(faceNormal, normalize(vec3f(-0.55, -0.25, 0.80))), 0.0);
  let faceColor = select(vec3f(0.150, 0.140, 0.130), vec3f(0.030, 0.200, 0.250), isWater);
  let lineColor = select(vec3f(0.62, 0.50, 0.36), vec3f(0.45, 0.92, 0.95), isWater);
  return vec4f(mix(faceColor * light, lineColor * (0.35 + 0.65 * light), line * 0.7), line);
}
