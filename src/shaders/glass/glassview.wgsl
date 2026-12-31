/*
 * Draws the glass. Every pixel follows a ray through air, glass and water as light really goes: at each boundary it is bent
 * by the refractive index (Snell), a share is mirrored (Fresnel), and where it cannot leave it is mirrored completely.
 * Red, green and blue are bent by slightly different amounts, which gives edges their thin coloured lines.
 *
 * The surroundings are a photograph of a studio with its true brightness (HDRI), behind the grey sweep the glass stands on.
 */

struct Shot {
  eye: vec3f,
  /// Tangent of half the vertical field of view.
  tanHalf: f32,
  right: vec3f,
  aspect: f32,
  up: vec3f,
  /// Rays per pixel.
  samples: f32,
  forward: vec3f,
  /// How much more blue light is bent than red, 1 as in life. 0 draws all colours with one ray.
  dispersion: f32,
  size: vec2f,
  /// Brightness of the studio's lamps, and of the bubbles.
  lamps: f32,
  sparkle: f32,
}

struct Fizz {
  position: vec3f,
  radius: f32,
  velocity: vec3f,
  life: f32,
}

@group(1) @binding(0) var<uniform> shot: Shot;
@group(1) @binding(1) var environmentTexture: texture_2d<f32>;
@group(1) @binding(2) var wrapSampler: sampler;
@group(1) @binding(3) var surfaceTexture: texture_3d<f32>;
@group(1) @binding(4) var occupancyTexture: texture_3d<f32>;
@group(1) @binding(5) var linearSampler: sampler;
@group(1) @binding(6) var<storage, read> fizz: array<Fizz>;
@group(1) @binding(7) var<storage, read> fizzCells: array<u32>;

const PI = 3.1415927;
/// Where the photograph shows the middle between its two strip lights, and how far to the side of it they stand, in radians.
const PHOTO_MIDDLE = 0.595;
const PHOTO_LAMP = 1.22;
/// The middle of the photograph shows a third lamp, which stays out of the picture.
const PHOTO_HIDDEN = 0.45;
/// Where the lamps stand in this scene, and how much wider they are.
const LAMP_LEFT = 1.95;
const LAMP_RIGHT = 1.95;
const LAMP_WIDER = 0.15;
/// Makes the lamps taller.
const LAMP_SQUEEZE = 0.62;
/// Light of the two lamps, and of the low blue one behind the glass that colours the stream.
const LAMP_WHITE = vec3f(0.80, 0.90, 1.00);
const LAMP_BLUE = vec3f(0.115, 0.225, 0.40);
/// The photograph is brighter than the picture is meant to be.
const STUDIO_LIGHT = 0.07;
/// Direction towards the main light, which throws the shadow.
const KEY_LIGHT = vec3f(-0.7790, -0.3795, 0.4993);

const GLASS_INDEX = 1.517;
const WATER_INDEX = 1.333;
/// The density at which the water's surface is drawn.
const WATER_EDGE = 0.27;
/// Nearest that a ray comes to a side of the glass.
const TOUCH = 1.5e-4;
/// Box around everything that can be hit, in scene coordinates.
const BOX_LOW = vec3f(-0.60, -0.44, 0.0);
const BOX_HIGH = vec3f(0.46, 0.44, 1.83);

/// Water this close to the glass, in cells, counts as touching it.
const WALL_REACH = 2.3;

const AIR = 0u;
const WATER = 1u;
const GLASS = 2u;

// ---- Surroundings --------------------------------------------------------------------------------------------------

fn studio(d: vec3f) -> vec3f {
  // Angle from straight behind the glass, to the left and right. The photograph is stretched there, which moves the two strip
  // lights closer together, to where refraction at the sides of the glass and of the stream picks them up.
  let angle = atan2(d.x, d.y);
  let isRight = angle > 0.0;
  let lamp = select(LAMP_LEFT, LAMP_RIGHT, isRight);
  let beside = abs(angle) - lamp;
  let a = lamp + sign(beside) * max(abs(beside) - LAMP_WIDER, 0.0);
  let stretched =
    select(
      PHOTO_LAMP + (a - lamp) * (PI - PHOTO_LAMP) / (PI - lamp),
      max(a * PHOTO_LAMP / lamp, PHOTO_HIDDEN),
      a < lamp,
    );
  let uv =
    vec2f(PHOTO_MIDDLE + sign(angle) * stretched / (2.0 * PI), 0.5 - asin(clamp(d.z * LAMP_SQUEEZE, -1.0, 1.0)) / PI);
  let light = textureSampleLevel(environmentTexture, wrapSampler, uv, 0.0).rgb * STUDIO_LIGHT;
  // The lamps get their own colour and brightness. Walls, floor and ceiling stay as they are in the photograph.
  let isLamp = smoothstep(0.15, 0.6, max(light.r, max(light.g, light.b))) * smoothstep(0.03, 0.10, d.z);
  return mix(light * vec3f(0.92, 0.98, 1.08) + vec3f(0.012, 0.017, 0.021), LAMP_WHITE * shot.lamps, isLamp);
}

/// How much of the main light reaches a point of the table past the glass: soft, and never quite dark, for glass lets light through.
fn shadow(p: vec3f) -> f32 {
  var clear = 1.0;
  var t = 0.012;
  for (var i = 0; i < 40 && t < 2.2; i++) {
    let q = p + KEY_LIGHT * t;
    // Only the outline counts, so the room for the water is closed.
    let glass = glass_at(q);
    let outline = select(glass.distance, -glass.room, glass.room > 0.0 && q.z < 1.15);
    clear = min(clear, 0.5 + 0.5 * outline / (0.012 + 0.055 * t));
    if (clear <= 0.0 || q.z > 1.3) {
      break;
    }
    t += clamp(abs(outline) * 0.7, 0.008, 0.12);
  }
  clear = saturate(clear);
  return clear * clear * (3.0 - 2.0 * clear);
}

/// The grey sweep: one sheet that is table and background at once, a little brighter towards the upper left.
fn sweep(d: vec3f) -> vec3f {
  let height = d.z + 0.10 * abs(d.x);
  let level =
    0.0505
      + 0.017 * smoothstep(-0.385, -0.285, height)
      + (0.036 - 0.35 * clamp(d.x, -0.075, 0.075)) * smoothstep(-0.275, -0.165, height);
  return level * vec3f(0.985, 0.965, 1.065);
}

/// Whether the ray has come through water. What stands in the dark behind the glass is seen only then: in the empty glass the
/// thick floor would show it twice.
var<private> soaked: bool;

/// 1 between two values, with soft ends of a given width.
fn between(low: f32, high: f32, soft: f32, x: f32) -> f32 {
  return smoothstep(low - soft, low + soft, x) * (1.0 - smoothstep(high - soft, high + soft, x));
}

/// A large, dim window behind the camera, half covered by a cloth. Only the front of the glass mirrors it. Every other side would
/// show it once more, a little shifted.
fn window(d: vec3f) -> vec3f {
  // Where on the glass it is seen, -1 at its left edge and 1 at its right.
  let u = sign(d.x) * cos(0.5 * abs(atan2(d.x, d.y)));
  let sill = -0.30 - 0.20 * exp(-pow((u + 0.32) / 0.22, 2.0)) - 0.32 * smoothstep(0.1, 0.65, u);
  let folds = 0.42 + 0.30 * between(-0.62, -0.18, 0.08, u) + 0.12 * between(0.40, 0.62, 0.08, u) + 0.04 * sin(41.0 * u);
  let open =
    smoothstep(sill - 0.05, sill + 0.08, d.z) * (1.0 - smoothstep(0.15, 0.6, d.z)) * between(-0.85, 0.82, 0.1, u);
  return shot.lamps * open * folds * vec3f(1.0, 0.97, 0.98);
}

/// Light from a direction, for a ray that has left the glass at `p`.
fn scene(p: vec3f, d: vec3f) -> vec3f {
  // Radians to the right of straight behind the glass.
  let angle = atan2(d.x, d.y);
  let blue = LAMP_BLUE * shot.lamps * between(0.17, 0.52, 0.05, angle) * between(-0.10, 0.045, 0.03, d.z);
  if (d.z < -1e-4) {
    // The table.
    let t = -p.z / d.z;
    let q = p + d * max(t, 0.0);
    let distance = length(q.xy);
    // Far to the sides the sheet ends, and only the lamps shine in the table.
    let far = smoothstep(0.8, 2.6, distance) * smoothstep(0.75, 1.35, abs(angle));
    var light = sweep(vec3f(d.x, d.y, max(d.z, -0.5)));
    light = mix(light, vec3f(0.010, 0.012, 0.014), far);
    let low = smoothstep(-0.62, -0.25, d.z) * smoothstep(0.6, 1.6, distance);
    let streak = exp(-pow((angle + 0.60) / 0.048, 2.0)) + 0.22 * between(-1.15, -0.62, 0.06, angle);
    let edge = 0.15 * between(0.80, 1.30, 0.12, angle);
    light += shot.lamps * low * (0.62 * streak + edge) * LAMP_WHITE;
    if (distance < 3.0) {
      let lit = shadow(vec3f(q.xy, 0.0));
      // Close under the foot no light from the room gets in either. And right behind the glass, where only rays through it look.
      let foot = smoothstep(0.0, 0.08, distance - 0.17);
      let behind =
        select(0.0, 1.0 - smoothstep(0.45, 1.15, length((q.xy - vec2f(0, 0.76)) / vec2f(0.50, 0.42))), soaked);
      light *= mix(0.55, 1.0, lit) * mix(0.62, 1.0, foot) * (1.0 - 0.70 * behind);
    }
    // Steeply back towards the viewer it is dark, but for one streak: this is what the calm water mirrors from below.
    let back = smoothstep(0.10, 0.34, -d.y) * smoothstep(0.35, 0.6, -d.z);
    light = mix(light, vec3f(0.006), back);
    light += shot.lamps * 0.30 * LAMP_WHITE * exp(-pow((angle + 1.95) / 0.20, 2.0)) * smoothstep(0.6, 0.8, -d.z);
    return light + blue;
  }
  // The sweep hangs behind the glass, brighter higher up. Around and above it is the studio.
  let wall = (1.0 - smoothstep(0.52, 0.80, abs(angle))) * (1.0 - smoothstep(0.55, 0.85, d.z));
  let hung =
    sweep(vec3f(d.xy, 0.0))
      + vec3f(0.058, 0.054, 0.056) * smoothstep(0.02, 0.35, d.z)
      + 0.30 * shot.lamps * exp(-pow((angle + 0.50) / 0.07, 2.0)) * between(0.10, 0.40, 0.06, d.z);
  if (wall >= 1.0) {
    return hung + blue;
  }
  return mix(studio(d), hung, wall) + blue;
}

// ---- Water ---------------------------------------------------------------------------------------------------------

/// Where to read the density for a point. Particles keep off the glass, so next to it the water a little further in counts. Without
/// that a film of air would lie between the two.
fn water_place(p: vec3f, glass: GlassPoint) -> vec3f {
  let reach = WALL_REACH * params.dx;
  if (glass.room <= 0.0 || glass.room >= reach) {
    return p;
  }
  return p + glass.normal * (reach - glass.room);
}

fn water_density(p: vec3f) -> f32 {
  let size = vec3f(params.surfaceSize) * params.voxel;
  return textureSampleLevel(surfaceTexture, linearSampler, (p - TANK_ORIGIN) / size, 0.0).r;
}

/// Density at a point whose place was found by water_place. The smoothed water reaches a little through the thin wall, which must
/// not show on the outside.
fn wetted(place: vec3f, glass: GlassPoint) -> f32 {
  if (glass.room < 0.0 && glass.room > -0.035 && place.z < 1.13) {
    return 0.0;
  }
  return water_density(place);
}

fn density_at(p: vec3f) -> f32 {
  let glass = glass_at(p);
  return wetted(water_place(p, glass), glass);
}

fn water_normal(p: vec3f) -> vec3f {
  let glass = glass_at(p);
  let q = water_place(p, glass);
  let e = vec2f(params.voxel * 2.2, 0);
  var n =
    vec3f(
      water_density(q - e.xyy) - water_density(q + e.xyy),
      water_density(q - e.yxy) - water_density(q + e.yxy),
      water_density(q - e.yyx) - water_density(q + e.yyx),
    );
  // At the glass the water does not change towards it.
  let near = 1.0 - smoothstep(0.0, WALL_REACH * params.dx, glass.room);
  if (glass.room > 0.0) {
    n -= glass.normal * dot(n, glass.normal) * near;
  }
  return normalize(n + vec3f(0, 0, 1e-6));
}

// ---- Following a ray -----------------------------------------------------------------------------------------------

struct Hit {
  distance: f32,
  /// 0 left the box, 1 the glass, 2 the surface of the water.
  kind: u32,
}

/// Distances at which a ray enters and leaves the box.
fn box_range(p: vec3f, d: vec3f) -> vec2f {
  let inverse = 1.0 / select(d, vec3f(1e-7), abs(d) < vec3f(1e-7));
  let a = (BOX_LOW - p) * inverse;
  let b = (BOX_HIGH - p) * inverse;
  let low = min(a, b);
  let high = max(a, b);
  return vec2f(max(max(low.x, low.y), max(low.z, 0.0)), min(high.x, min(high.y, high.z)));
}

/// Through air or water to the next boundary.
fn march(p: vec3f, d: vec3f, wet: bool) -> Hit {
  let range = box_range(p, d);
  if (range.x >= range.y) {
    return Hit(0.0, 0u);
  }
  let blockSize = 8.0 * params.voxel;
  let inverse = 1.0 / select(d, vec3f(1e-7), abs(d) < vec3f(1e-7));
  var t = range.x;
  var before = t;
  for (var i = 0; i < 260 && t < range.y; i++) {
    let q = p + d * t;
    let glass = glass_at(q);
    if (glass.distance < TOUCH && t > range.x + 1e-6) {
      return Hit(t, 1u);
    }
    var step = max(abs(glass.distance) * 0.98, 1e-4);
    if (glass.room > 0.0 && glass.room < WALL_REACH * params.dx) {
      // Here the density is read a little aside (water_place), so the ends of blocks cannot be trusted.
      step = min(step, params.voxel);
    }
    let place = water_place(q, glass);
    let block = floor((place - TANK_ORIGIN) / blockSize);
    let extremes = textureLoad(occupancyTexture, vec3i(block), 0).rg;
    if (select((extremes.r < WATER_EDGE), (extremes.g > WATER_EDGE), wet)) {
      // Nothing changes within this block.
      let low = (block * blockSize - (place - TANK_ORIGIN)) * inverse;
      let high = ((block + 1.0) * blockSize - (place - TANK_ORIGIN)) * inverse;
      let exits = max(low, high);
      before = t;
      step = min(step, max(min(exits.x, min(exits.y, exits.z)), 0.0) + 2e-4);
    } else {
      let value = wetted(place, glass) - WATER_EDGE;
      if ((value > 0.0) != wet) {
        var low = before;
        var high = t;
        for (var n = 0; n < 6; n++) {
          let middle = 0.5 * (low + high);
          if ((density_at(p + d * middle) > WATER_EDGE) != wet) {
            high = middle;
          } else {
            low = middle;
          }
        }
        return Hit(high, 2u);
      }
      before = t;
      step = min(step, params.voxel * clamp(1.6 * abs(value) / WATER_EDGE, 0.3, 0.9));
    }
    t += step;
  }
  return Hit(range.y, 0u);
}

/// Through the glass to its other side.
fn march_glass(p: vec3f, d: vec3f) -> f32 {
  var t = 0.0;
  for (var i = 0; i < 90; i++) {
    let distance = glass_at(p + d * t).distance;
    if (distance > -TOUCH && t > 0.0) {
      break;
    }
    t += max(-distance * 0.98, 1.2e-4);
  }
  return t;
}

/// Share of light that a smooth surface mirrors. `ratio` is the index of the far side over that of the near one.
fn mirrored(cosine: f32, ratio: f32) -> f32 {
  let g2 = ratio * ratio - 1.0 + cosine * cosine;
  if (g2 <= 0.0) {
    return 1.0;
  }
  let g = sqrt(g2);
  let a = (g - cosine) / (g + cosine);
  let b = (cosine * (g + cosine) - 1.0) / (cosine * (g - cosine) + 1.0);
  return 0.5 * a * a * (1.0 + b * b);
}

// ---- Tiny bubbles --------------------------------------------------------------------------------------------------

/// Light from the bubbles along a piece of a ray through water. rgb: their light, a: the share that passes between them.
///
/// Each is a ball of air. Near its edge light is mirrored completely, because it cannot get from water into air at a flat
/// angle, and the middle spreads what lies behind. So a bubble shows the lamps of the studio as glints on a dark ring.
fn fizz_light(p: vec3f, d: vec3f, distance: f32, pixel: f32) -> vec4f {
  let origin = p - TANK_ORIGIN;
  let inverse = 1.0 / select(d, vec3f(1e-7), abs(d) < vec3f(1e-7));
  let way = select(vec3i(-1), vec3i(1), d > vec3f(0));
  var cell = vec3i(floor(origin / FIZZ_CELL));
  var exits = ((vec3f(cell) + select(vec3f(0), vec3f(1), d > vec3f(0))) * FIZZ_CELL - origin) * inverse;
  let stride = abs(inverse) * FIZZ_CELL;
  var light = vec3f(0);
  var passes = 1.0;
  var t = 0.0;
  for (var i = 0; i < 110 && t < distance && passes > 0.02; i++) {
    let next = min(exits.x, min(exits.y, exits.z));
    if (all(cell >= vec3i(0)) && all(cell < FIZZ_GRID)) {
      let start = fizz_cell(cell);
      let count = min(fizzCells[start], FIZZ_ROOM);
      for (var n = 0u; n < count; n++) {
        let bubble = fizz[fizzCells[start + 1u + n]];
        let offset = bubble.position - origin;
        let along = dot(offset, d);
        // Each bubble counts only in the cell that holds the nearest point of the ray.
        if (along < t || along >= min(next, distance)) {
          continue;
        }
        let across = d * along - offset;
        let gap = length(across);
        let cover = saturate((bubble.radius - gap) / pixel + 0.5) * min(1.0, 1.6 * bubble.radius / pixel);
        if (cover <= 0.0) {
          continue;
        }
        let q = min(gap / bubble.radius, 0.985);
        let side = across / max(gap, 1e-7);
        let n0 = side * q - d * sqrt(1.0 - q * q);
        let mirror = reflect(d, n0);
        let at = p + d * along;
        var color = scene(at, mirror);
        if (q < 0.75) {
          let share = mirrored(sqrt(1.0 - q * q), 1.0 / WATER_INDEX);
          let turn = 2.0 * (asin(WATER_INDEX * q) - asin(q));
          let through = normalize(d * cos(turn) + side * sin(turn));
          color = mix(scene(at, through), color, share);
        }
        // The lamps themselves are far smaller than a pixel in here. They add a glint on the side of the light, and one across it.
        let facing = dot(n0, normalize(KEY_LIGHT - d));
        let glint =
          smoothstep(0.80, 0.97, facing) * 1.5 + smoothstep(
            0.90,
            0.99,
            dot(n0, normalize(vec3f(0.55, -0.35, -0.6))),
          ) * 0.5;
        color += (glint + 0.10) * shot.sparkle * vec3f(0.90, 0.98, 1.0);
        light += passes * cover * color;
        passes *= 1.0 - cover;
      }
    }
    t = next;
    if (exits.x <= exits.y && exits.x <= exits.z) {
      cell.x += way.x;
      exits.x += stride.x;
    } else if (exits.y <= exits.z) {
      cell.y += way.y;
      exits.y += stride.y;
    } else {
      cell.z += way.z;
      exits.z += stride.z;
    }
  }
  return vec4f(light, passes);
}

// ---- Putting it together -------------------------------------------------------------------------------------------

fn index_of(medium: u32, glassIndex: f32, waterIndex: f32) -> f32 {
  if (medium == GLASS) {
    return glassIndex;
  }
  return select(1.0, waterIndex, medium == WATER);
}

fn trace(start: vec3f, direction: vec3f, glassIndex: f32, waterIndex: f32, most: i32) -> vec3f {
  var p = start;
  var d = direction;
  var medium = AIR;
  soaked = false;
  var light = vec3f(0);
  var passes = vec3f(1);
  for (var i = 0; i < most; i++) {
    var normal: vec3f; // towards the side the ray comes from
    var next = GLASS;
    if (medium == GLASS) {
      let t = march_glass(p, d);
      p += d * t;
      // Thick glass is faintly green-grey.
      passes *= exp(-t * vec3f(0.34, 0.22, 0.24));
      let glass = glass_at(p);
      normal = -glass.normal;
      next = select(AIR, WATER, glass.room > -0.004 && density_at(p + glass.normal * 0.002) > WATER_EDGE);
    } else {
      let hit = march(p, d, medium == WATER);
      if (medium == WATER && hit.distance > 0.0) {
        let pixel = shot.tanHalf * 2.0 / shot.size.y * distance(p, shot.eye) * 1.1;
        let bubbles = fizz_light(p, d, hit.distance, pixel);
        light += passes * bubbles.rgb;
        soaked = true;
        passes *= bubbles.a * exp(-hit.distance * vec3f(0.15, 0.07, 0.03));
      }
      if (hit.kind == 0u) {
        return light + passes * scene(p, d);
      }
      p += d * hit.distance;
      if (hit.kind == 1u) {
        normal = glass_at(p).normal;
        // The round rim gathers the dark ceiling into a thin line.
        passes *= mix(1.0, 0.3, smoothstep(1.1440, 1.1485, p.z));
      } else {
        // Folded water is seen through many layers, and gets bluer with each.
        if (i > 3) {
          passes *= vec3f(0.90, 0.975, 0.99);
        }
        normal = water_normal(p) * select(1.0, -1.0, medium == WATER);
        next = select(WATER, AIR, medium == WATER);
      }
    }

    // A boundary is always seen from the front.
    if (dot(d, normal) > 0.0) {
      normal = normalize(normal - d * (dot(d, normal) + 1e-3));
    }
    let ratio = index_of(next, glassIndex, waterIndex) / index_of(medium, glassIndex, waterIndex);
    let cosine = clamp(-dot(d, normal), 0.0, 1.0);
    let share = mirrored(cosine, ratio);
    let mirror = reflect(d, normal);
    if (share >= 0.999) {
      d = mirror;
      p += normal * 4e-4;
    } else {
      // The mirrored share goes straight to the surroundings. Following it too would double the rays at every boundary.
      var seen = scene(p, mirror);
      if (i == 0 && next == GLASS) {
        seen += window(mirror);
      }
      if (next == GLASS || medium == GLASS) {
        // The lamps are flagged off from the walls of the glass, so there only glancing light shows them.
        seen = min(seen, vec3f(mix(0.10, 1.0, smoothstep(0.10, 0.5, share))) + window(mirror) * f32(i == 0));
      }
      light += passes * share * seen;
      passes *= 1.0 - share;
      d = normalize(d / ratio + normal * (cosine / ratio - sqrt(1.0 - (1.0 - cosine * cosine) / (ratio * ratio))));
      p -= normal * 4e-4;
      medium = next;
    }
    if (max(passes.r, max(passes.g, passes.b)) < 0.01) {
      return light;
    }
  }
  return light + passes * scene(p, d);
}

/// Light along a ray, with each colour bent on its own.
fn bent(p: vec3f, d: vec3f, most: i32) -> vec3f {
  if (shot.dispersion <= 0.0) {
    return trace(p, d, GLASS_INDEX, WATER_INDEX, most);
  }
  let spread = shot.dispersion * vec2f(0.013, 0.005);
  return
    vec3f(
      trace(p, d, GLASS_INDEX - spread.x, WATER_INDEX - spread.y, most).r,
      trace(p, d, GLASS_INDEX, WATER_INDEX, most).g,
      trace(p, d, GLASS_INDEX + spread.x, WATER_INDEX + spread.y, most).b,
    );
}

fn look(d: vec3f) -> vec3f {
  let range = box_range(shot.eye, d);
  if (range.x < range.y) {
    let first = march(shot.eye, d, false);
    if (first.kind != 0u) {
      return bent(shot.eye, d, 16);
    }
  }
  var light = scene(shot.eye, d);
  if (d.z < -1e-4) {
    // The table is a little glossy, and mirrors the glass faintly.
    let q = shot.eye + d * (-shot.eye.z / d.z);
    let mirror = vec3f(d.xy, -d.z);
    let start = vec3f(q.xy, 1e-3);
    let reach = box_range(start, mirror);
    if (reach.x < reach.y) {
      let hit = march(start, mirror, false);
      if (hit.kind != 0u) {
        let share = 0.09 * exp(-1.0 * hit.distance);
        light = mix(light, trace(start, mirror, GLASS_INDEX, WATER_INDEX, 8), share);
      }
    }
  }
  return light;
}

/// Bright light rolls off softly instead of being cut, then gamma.
fn develop(light: vec3f) -> vec3f {
  let c = select(light, 0.6 + 0.4 * (1.0 - exp(-(light - 0.6) / 0.4)), light > vec3f(0.6));
  return select(1.055 * pow(max(c, vec3f(0)), vec3f(1.0 / 2.4)) - 0.055, 12.92 * c, c <= vec3f(0.0031308));
}

@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  var sum = vec3f(0);
  let samples = i32(shot.samples);
  for (var i = 0; i < samples; i++) {
    let shift = select(vec2f(0), vec2f(0.25, -0.25) * f32(2 * i - 1), samples > 1);
    let uv = (pixel.xy + shift) / shot.size * vec2f(2, -2) + vec2f(-1, 1);
    let d = normalize(shot.forward + shot.tanHalf * (uv.x * shot.aspect * shot.right + uv.y * shot.up));
    sum += develop(look(d));
  }
  // A trace of noise hides steps in the dark, smooth background.
  let noise = hash1(u32(pixel.x) + u32(pixel.y) * 8192u) - 0.5;
  return vec4f(sum / f32(samples) + noise / 255.0, 1);
}
