/*
 * The shape of the basin and its chute, for the solver.
 *
 * Scene coordinates: metres, z up, the origin in the middle of the basin's rim box. Keep the numbers in step with
 * basin/sink.ts, which holds the same shape as a list of faces for the renderer.
 */

/// Scene coordinates of the lower corner of the solver grid. The same as TANK_ORIGIN in basin/tank.ts.
const TANK_ORIGIN = vec3f(-3.04, -1.08, -0.24);

/// Height of the ground.
const GROUND = -0.187;

/// Distance to a box that is centred on the origin, negative inside.
fn box_distance(p: vec3f, half: vec3f) -> f32 {
  let q = abs(p) - half;
  return length(max(q, vec3f(0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

/// Distance to the steel at a point of the scene, negative inside it.
fn sink_distance(p: vec3f) -> f32 {
  // Each part is a block with a smaller, open block taken out of it.
  let basinPlace = p - vec3f(-0.0237, 0.0, 0.0);
  let basinBlock = box_distance(basinPlace, vec3f(0.6, 0.6, 0.18));
  let basinRoom = box_distance(basinPlace - vec3f(0, 0, 0.9043), vec3f(0.5307, 0.5307, 1.0));
  let basin = max(basinBlock, -basinRoom);
  if (params.outlet.w > 0.0) {
    return basin;
  }

  // The chute lies along x and is tilted by 15 degrees.
  let fromStart = p - vec3f(-2.5785, 0.0, 0.7483);
  let chutePlace =
    vec3f(
      dot(fromStart, vec3f(0.9658, 0.0, -0.2592)) - 1.0925,
      fromStart.y,
      dot(fromStart, vec3f(0.2592, 0.0, 0.9658)),
    );
  let chuteBlock = box_distance(chutePlace - vec3f(0, 0, 0.0776), vec3f(1.0925, 0.2508, 0.0776));
  let chuteRoom = box_distance(chutePlace - vec3f(0, 0, 1.0615), vec3f(3.0, 0.1953, 1.0));
  return min(basin, max(chuteBlock, -chuteRoom));
}
