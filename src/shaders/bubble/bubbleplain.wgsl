/*
 * The views that show how the bubbles work: their mesh, clay without light and reflections, and the thickness of the
 * film.
 */

const SKY_WIRE = vec3f(0.059, 0.094, 0.149);
const WATER_WIRE = vec3f(0.075, 0.149, 0.243);
const SKY_CLAY = vec3f(0.32, 0.32, 0.32);
const WATER_CLAY = vec3f(0.84, 0.84, 0.84);
const SKY_DATA = vec3f(0.063, 0.067, 0.082);
const WATER_DATA = vec3f(0.11, 0.122, 0.137);
const LINE_WIRE = vec3f(0.48, 0.76, 0.96);

fn clay() -> bool {
  return scene.mode.x == 1.0;
}

fn thicknessView() -> bool {
  return scene.mode.x == 2.0;
}

fn horizonFade(p: vec3f) -> f32 {
  return exp(-max(distance(p, scene.eye.xyz) - 8.0, 0.0) * 0.13);
}

struct FloorOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) contact: f32,
}

@vertex
fn floorVertex(@location(0) p: vec2f) -> FloorOut {
  let here = waterAt(p);
  let d = scene.mode.y;
  let slope =
    vec2f(
      waterAt(p + vec2f(d, 0.0)).x - waterAt(p - vec2f(d, 0.0)).x,
      waterAt(p + vec2f(0.0, d)).x - waterAt(p - vec2f(0.0, d)).x,
    ) / (2.0 * d);
  let world = vec3f(p.x, here.x, p.y);
  return FloorOut(scene.viewProj * vec4f(world, 1.0), world, vec3f(-slope.x, 1.0, -slope.y), here.y);
}

/// Clay lighting; 1 on flat water
fn clayLight(normal: vec3f) -> f32 {
  let n = normalize(normal);
  let key = normalize(vec3f(-0.4, 0.8, 0.6));
  return 1.0 + 0.9 * (dot(n, key) - key.y) - 0.5 * (1.0 - n.y);
}

@fragment
fn waterFragment(in: FloorOut) -> @location(0) vec4f {
  let fade = horizonFade(in.world);
  if (clay()) {
    let shade = clayLight(in.normal) * (1.0 - 0.45 * in.contact);
    return vec4f(mix(SKY_CLAY, WATER_CLAY * shade, fade), 1.0);
  }
  if (thicknessView()) {
    return vec4f(mix(SKY_DATA, WATER_DATA * clayLight(in.normal), fade), 1.0);
  }
  let glint = clamp(clayLight(in.normal) - 1.0, -0.4, 0.8);
  return vec4f(mix(SKY_WIRE, WATER_WIRE * (1.0 + 1.5 * glint), fade), 1.0);
}

@fragment
fn gridFragment(in: FloorOut) -> @location(0) vec4f {
  let fade = horizonFade(in.world);
  if (clay()) {
    return vec4f(vec3f(0.35), 0.14 * fade);
  }
  let steep = min(length(in.normal.xz), 0.6);
  return vec4f(LINE_WIRE, (0.16 + 0.5 * steep) * fade);
}

@fragment
fn dropFragment(in: DropOut) -> @location(0) vec4f {
  if (dot(in.across, in.across) > 1.0) {
    discard;
  }
  let shade = max(clayLight(dropNormal(in)), 0.4);
  return vec4f(select(LINE_WIRE, WATER_CLAY, clay()) * shade * 0.8, 1.0);
}

/// Dark blue through teal to pale yellow. Keep in step with the legend in bubble.css.
fn thicknessColor(t: f32) -> vec3f {
  var stops =
    array<vec3f, 8>(
      vec3f(0.031, 0.114, 0.345),
      vec3f(0.145, 0.204, 0.580),
      vec3f(0.133, 0.369, 0.659),
      vec3f(0.114, 0.569, 0.753),
      vec3f(0.255, 0.714, 0.769),
      vec3f(0.498, 0.804, 0.733),
      vec3f(0.780, 0.914, 0.706),
      vec3f(1.000, 0.980, 0.690),
    );
  let p = clamp(t, 0.0, 1.0) * 7.0;
  let i = min(u32(p), 6u);
  return mix(stops[i], stops[i + 1u], p - f32(i));
}

@fragment
fn clayFragment(in: FilmOut) -> @location(0) vec4f {
  if (thicknessView()) {
    return vec4f(thicknessColor(in.thickness), 1.0);
  }
  let n = normalize(in.normal);
  let sky = 0.62 + 0.38 * n.y;
  let key = max(dot(n, normalize(vec3f(-0.4, 0.8, 0.6))), 0.0);
  let contact = 1.0 - 0.35 * exp(-in.world.y * 9.0);
  return vec4f(vec3f(0.72 * sky + 0.22 * key) * contact, 1.0);
}

@fragment
fn edgeFragment(in: FilmOut) -> @location(0) vec4f {
  let view = normalize(scene.eye.xyz - in.world);
  let facing = dot(normalize(in.normal), view);
  if (clay()) {
    return vec4f(vec3f(0.12, 0.15, 0.2), 0.35);
  }
  // Far side of the dome is dimmer; grazing edges glow.
  let side = select(0.07, 0.17, facing > 0.0);
  let glow = pow(1.0 - abs(facing), 2.0) * 0.10;
  return vec4f(LINE_WIRE, side + glow);
}
