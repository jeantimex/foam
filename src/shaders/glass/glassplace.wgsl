/*
 * Where the box of the simulation stands. Scene coordinates: metres, z up, the origin under the middle of the glass on the
 * table. Everything is ten times as large as in life (glass/shape.ts).
 */

/// Scene coordinates of the lower corner of the solver grid. The same as GLASS_ORIGIN in glass/pour.ts.
const TANK_ORIGIN = vec3f(-0.62, -0.46, -0.04);
/// Height of the table.
const GROUND = 0.0;
