/*
 * Draws the glass. Every pixel follows a ray through air, glass and water as light really goes: at each boundary it is bent
 * by the refractive index (Snell), a share is mirrored (Fresnel), and where it cannot leave it is mirrored completely.
 * Red, green and blue are bent by slightly different amounts, which gives edges their thin coloured lines.
 *
 * The surroundings are those of the basin: the same room (surroundings.wgsl), the same sun, and the walnut boards of its floor
 * (boards.wgsl).
 */

@group(1) @binding(1) var linearSampler: sampler;
@group(1) @binding(3) var surfaceTexture: texture_3d<f32>;
@group(1) @binding(4) var occupancyTexture: texture_3d<f32>;
@group(1) @binding(6) var<storage, read> fizz: array<Fizz>;
@group(1) @binding(7) var<storage, read> fizzCells: array<vec2u>;
@group(1) @binding(8) var<storage, read> fizzFirst: array<u32>;

const PI = 3.1415927;
/// Cosine and sine of the angle by which the room is turned around the glass, so that its window stands to the side of the first view.
const ROOM_TURN = vec2f(0.342, 0.940);
/// Direction towards the sun and its light, as in daylight.wgsl, but turned with the room.
const SUN =
  vec3f(ROOM_TURN.x * 0.19968 - ROOM_TURN.y * 0.84865, ROOM_TURN.y * 0.19968 + ROOM_TURN.x * 0.84865, 0.48982);
const SUNLIGHT = 2.6 * vec3f(1.0, 0.9204, 0.8288);
/// The boards are this much larger than those around the basin. In life they would be ten times as large, like everything here, but
/// the photograph is too coarse for that.
const BOARD_SCALE = 4.0;
/// Mean colour of the boards.
const WOOD_MEAN = vec3f(0.155, 0.107, 0.076);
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

/// Rays through the foot of the glass for each one elsewhere.
const FOOT_SAMPLES = 3;
/// Share of the three colours in what looks bright.
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
/// Total reflections after which a beam begins to spread, and after which nothing is left of its direction.
const SPREADS = 1.0;
const SPREAD = 5.0;

/// Shade of bubbles in the clay view, and how fast they fade with the water in front of them, per metre.
const CLAY_BUBBLE = 0.75;
const CLAY_DEPTH = 2.5;
/// Share of the light around it that foam gives back.
const FOAM_WHITE = 0.85;

const AIR = 0u;
const WATER = 1u;
const GLASS = 2u;

// ---- Surroundings --------------------------------------------------------------------------------------------------

/// How much of the sun reaches a point of the table past the glass: soft, and never quite dark, for glass lets light through.
fn shadow(p: vec3f) -> f32 {
  var clear = 1.0;
  var t = 0.012;
  for (var i = 0; i < 40 && t < 2.2; i++) {
    let q = p + SUN * t;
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

/// The boards of the table where a ray meets it: the walnut of the basin's floor (boards.wgsl). `d` points down.
fn wood_seen(p: vec3f, d: vec3f) -> vec3f {
  let q = p - d * (p.z / d.z);
  let pixel = distance(q, shot.eye) * 2.0 * shot.tanHalf / shot.size.y / sqrt(max(-d.z, 0.05));
  return boards(q / BOARD_SCALE, max(log2(pixel / (BOARD_SCALE * WOOD_SIZE) * 1024.0), 0.0));
}

/// Light of the room, see surroundings.wgsl.
fn room(d: vec3f, blur: f32) -> vec3f {
  let turned = vec2f(ROOM_TURN.x * d.x + ROOM_TURN.y * d.y, ROOM_TURN.x * d.y - ROOM_TURN.y * d.x);
  return surroundings(vec3f(turned, d.z), blur);
}

/// Mean light of the room from above.
fn sky() -> vec3f {
  // In the smallest picture but one, the upper row is everything above the horizon.
  let level = f32(textureNumLevels(environmentTexture) - 2u);
  return textureSampleLevel(environmentTexture, wrapSampler, vec2f(0.5, 0.25), level).rgb;
}

/// Light that comes out of the glass after many turns: the mean of what single rays bring, which is mostly the table and the dark
/// corners of the room, and seldom its window.
fn everywhere() -> vec3f {
  return shot.light * vec3f(0.165, 0.160, 0.148) * sky();
}

/// Light from a direction, for a ray that has left the glass at `p`. `wood` is the colour of the table there.
fn scene(p: vec3f, d: vec3f, wood: vec3f) -> vec3f {
  if (d.z >= -1e-4) {
    return shot.light * room(d, 0.0);
  }
  let q = p - d * (p.z / d.z);
  let distance = length(q.xy);
  var above = PI * sky();
  var lit = 1.0;
  if (distance < 3.0) {
    // Glass lets most of the light through. Close under the foot little light from the room gets in either.
    lit = mix(0.45, 1.0, shadow(vec3f(q.xy, 0.0)));
    above *= mix(0.55, 1.0, smoothstep(0.0, 0.10, distance - 0.225));
  }
  // The lacquer mirrors the room, blurred (Karis 2014, roughness 0.5).
  let a = min(0.25, exp2(9.28 * d.z)) * 0.5 + 0.0288;
  let share = 0.0337 * (0.754 - 1.04 * a) + 1.04 * a - 0.029;
  let sheen = share * room(d * vec3f(1, 1, -1), 5.0);
  return shot.light * (wood * (above + SUNLIGHT * SUN.z * lit) / PI + sheen);
}

/// The same with the grain of the table, for the rays that make up most of the picture. The others add only a faint reflection or a
/// tiny bubble, where grain cannot be made out, and looking it up would slow the picture down.
fn scene_in_full(p: vec3f, d: vec3f) -> vec3f {
  if (d.z < -1e-4) {
    return scene(p, d, wood_seen(p, d));
  }
  return scene(p, d, WOOD_MEAN);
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
/// angle, and the middle spreads what lies behind. So a bubble shows the window of the room as glints on a dark ring.
/// With `asClay` they are plain balls instead, fainter with the depth of water in front.
/// `inAir` is for foam above the water: thin films that are clear in the middle and white towards the edge.
fn fizz_light(p: vec3f, d: vec3f, distance: f32, pixel: f32, asClay: bool, inAir: bool) -> vec4f {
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
      var next_entry = fizzFirst[fizz_cell(cell)];
      while (next_entry != 0u) {
        let entry = fizzCells[next_entry];
        next_entry = entry.y;
        let bubble = fizz[entry.x];
        let offset = bubble.position - origin;
        let along = dot(offset, d);
        // Each bubble counts only in the cell that holds the nearest point of the ray.
        if (along < t || along >= min(next, distance)) {
          continue;
        }
        let across = d * along - offset;
        let gap = length(across);
        var cover =
          saturate((bubble.radius - gap) / pixel + 0.5) * min(1.0, 1.6 * bubble.radius / pixel) * shot.coverage;
        cover = min(cover, 1.0);
        if (cover <= 0.0) {
          continue;
        }
        let q = min(gap / bubble.radius, 0.985);
        let side = across / max(gap, 1e-7);
        let n0 = side * q - d * sqrt(1.0 - q * q);
        if (asClay) {
          let seen = cover * exp(-CLAY_DEPTH * select(along, 0.0, inAir));
          light += passes * seen * CLAY_BUBBLE * clay_light(n0);
          passes *= 1.0 - seen;
          continue;
        }
        let mirror = reflect(d, n0);
        let at = p + d * along;
        if (inAir) {
          // Light goes to and fro between many films, so what comes out is the mean of the room.
          let film = cover * mix(0.22, 0.9, q * q * q);
          let shine = mix(FOAM_WHITE * shot.light * sky() * (0.65 + 0.35 * n0.z), scene(at, mirror, WOOD_MEAN), 0.12);
          light += passes * film * shot.bubbleTint * shine;
          passes *= 1.0 - film;
          continue;
        }
        var color = scene(at, mirror, WOOD_MEAN);
        if (q < 0.75) {
          let share = mirrored(sqrt(1.0 - q * q), 1.0 / WATER_INDEX);
          let turn = 2.0 * (asin(WATER_INDEX * q) - asin(q));
          let through = normalize(d * cos(turn) + side * sin(turn));
          color = mix(scene(at, through, WOOD_MEAN), color, share);
        }
        // The sun is far smaller than a pixel in here. It adds a glint on the side of the light, and one across it.
        let facing = dot(n0, normalize(SUN - d));
        let glint =
          smoothstep(0.80, 0.97, facing) * 1.5 + smoothstep(
            0.90,
            0.99,
            dot(n0, normalize(vec3f(0.55, -0.35, -0.6))),
          ) * 0.5;
        color += (glint + 0.10) * shot.sparkle * vec3f(0.90, 0.98, 1.0);
        light += passes * cover * shot.bubbleTint * color;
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

/// Foam that stands above the water, along the piece of a ray through air up to `hit`.
fn foam_above(p: vec3f, d: vec3f, hit: Hit, asClay: bool) -> vec4f {
  let start = box_range(p, d).x;
  let way = hit.distance - start;
  if (way <= 0.0) {
    return vec4f(0, 0, 0, 1);
  }
  let entry = p + d * start;
  return fizz_light(entry, d, way, shot.tanHalf * 2.0 / shot.size.y * distance(entry, shot.eye) * 1.1, asClay, true);
}

/// Total reflections of the last ray that was followed.
var<private> turns: f32;

/// Follow one ray through everything. `first` is where it meets the glass or the water.
fn trace(start: vec3f, direction: vec3f, first: Hit, glassIndex: f32, waterIndex: f32, most: i32) -> vec3f {
  var p = start;
  var d = direction;
  var medium = AIR;
  var light = vec3f(0);
  var passes = vec3f(1);
  turns = 0.0;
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
      var hit = first;
      if (i > 0) {
        hit = march(p, d, medium == WATER);
      }
      if (medium == WATER && hit.distance > 0.0) {
        let pixel = shot.tanHalf * 2.0 / shot.size.y * distance(p, shot.eye) * 1.1;
        let bubbles = fizz_light(p, d, hit.distance, pixel, false, false);
        light += passes * bubbles.rgb;
        passes *= bubbles.a * exp(-hit.distance * vec3f(0.15, 0.07, 0.03));
        let tint = waterControls.tint;
        if (waterControls.transparency < 1.0 || any(tint < vec3f(1))) {
          // As in basinview.wgsl.
          let clear = pow(waterControls.transparency, max(hit.distance * 6.0, 0.0001));
          light += passes * (1.0 - clear) * tint * 0.32 * shot.light;
          passes *= clear * exp((tint - 1.0) * (hit.distance * 7.0));
        }
      }
      if (medium == AIR && shot.foam > 0.0) {
        let foam = foam_above(p, d, hit, false);
        light += passes * foam.rgb;
        passes *= foam.a;
      }
      if (hit.kind == 0u) {
        break;
      }
      p += d * hit.distance;
      if (hit.kind == 1u) {
        normal = glass_at(p).normal;
        // The round rim is thinner than a pixel. A little darker, it stays one line.
        passes *= mix(1.0, 0.5, smoothstep(1.1440, 1.1485, p.z));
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
    var share = mirrored(cosine, ratio);
    let mirror = reflect(d, normal);
    if (share < 0.999 && medium == AIR) {
      share = min(share * waterControls.reflections, 0.998);
    }
    if (share >= 0.999) {
      turns += 1.0;
      if (turns >= SPREAD) {
        break;
      }
      d = mirror;
      p += normal * 4e-4;
    } else {
      // The mirrored share goes straight to the surroundings. Following it too would double the rays at every boundary.
      light += passes * share * scene(p, mirror, WOOD_MEAN);
      passes *= 1.0 - share;
      d = normalize(d / ratio + normal * (cosine / ratio - sqrt(1.0 - (1.0 - cosine * cosine) / (ratio * ratio))));
      p -= normal * 4e-4;
      medium = next;
    }
    if (max(passes.r, max(passes.g, passes.b)) < 0.01) {
      return light;
    }
  }
  // The curved walls mirror a beam as wide as a pixel into ever more directions. After some turns it gathers light from everywhere,
  // which a single ray would show as noise. Passing straight through, however many layers there are, hardly spreads it.
  let spread = smoothstep(SPREADS, SPREAD, turns);
  if (spread >= 1.0) {
    return light + passes * everywhere();
  }
  return light + passes * mix(scene_in_full(p, d), everywhere(), spread);
}

/// Light along a ray on the screen. `hue` from -0.5 to 0.5 picks a wavelength within the red, the green and the blue third of the
/// spectrum, so that the rays of one pixel together cover all of it, and rainbows have no gaps. With `inColours` each third is
/// bent on its own, which takes three times as long. After some total reflections the colours are mixed again, and following them
/// one by one would only show as coloured noise.
fn bent(p: vec3f, d: vec3f, first: Hit, hue: f32, inColours: bool) -> vec3f {
  let spread = shot.dispersion * vec2f(0.013, 0.005);
  let green = hue * spread;
  var light = trace(p, d, first, GLASS_INDEX + green.x, WATER_INDEX + green.y, 14);
  let parted = 1.0 - smoothstep(0.5, 3.0, turns);
  if (inColours && shot.dispersion > 0.0 && parted > 0.0) {
    let red = green - spread;
    let blue = green + spread;
    let r = trace(p, d, first, GLASS_INDEX + red.x, WATER_INDEX + red.y, 14).r;
    let b = trace(p, d, first, GLASS_INDEX + blue.x, WATER_INDEX + blue.y, 14).b;
    light = mix(light, vec3f(r, light.g, b), parted);
  }
  return light;
}

/// Whether a ray passes the foot of the glass. Light is thrown to and fro in there, and neighbouring rays end up far apart.
fn meets_foot(d: vec3f) -> bool {
  let flat = max(dot(d.xy, d.xy), 1e-4);
  let nearest = shot.eye - d * dot(shot.eye.xy, d.xy) / flat;
  let slope = 0.27 * abs(d.z) / sqrt(flat);
  return length(nearest.xy) < 0.275 && nearest.z > -slope - 0.01 && nearest.z < 0.24 + slope;
}

fn look(d: vec3f, hue: f32, inColours: bool) -> vec3f {
  let range = box_range(shot.eye, d);
  if (range.x < range.y) {
    let first = march(shot.eye, d, false);
    if (first.kind != 0u) {
      return bent(shot.eye, d, first, hue, inColours);
    }
  }
  var light = scene_in_full(shot.eye, d);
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
        light = mix(light, trace(start, mirror, hit, GLASS_INDEX, WATER_INDEX, 8), share);
      }
    }
  }
  return light;
}

// ---- Clay and particles --------------------------------------------------------------------------------------------

/// The plain views: shapes without mirrors and without bending, so everything is seen where it is. Of the glass only a pale outline is
/// left. With `solid` the water is drawn as clay, with the bubbles in it. Otherwise it is left out, and glassgrains.wgsl draws its
/// particles on top.
fn plain(d: vec3f, solid: bool) -> vec3f {
  var p = shot.eye;
  var outline = 0.0;
  // Foam above the water, and how much of what lies behind it still shows.
  var foam = vec4f(0, 0, 0, 1);
  var shade = 0.05;
  if (d.z < -1e-4) {
    let q = p - d * (p.z / d.z);
    shade = 0.13 * clay_light(vec3f(0, 0, 1)) * mix(0.62, 1.0, shadow(vec3f(q.xy, 0.0)));
  }
  if (!solid) {
    shade = 0.012;
  }
  // Rim and foot, each entered and left on the near and on the far side.
  for (var i = 0; i < 6; i++) {
    let hit = march(p, d, false);
    if (solid && shot.foam > 0.0) {
      let piece = foam_above(p, d, hit, true);
      foam = vec4f(foam.rgb + foam.a * piece.rgb, foam.a * piece.a);
    }
    if (hit.kind == 0u) {
      break;
    }
    p += d * hit.distance;
    var normal: vec3f;
    var isWater = hit.kind == 2u;
    if (isWater) {
      normal = water_normal(p);
    } else {
      normal = glass_at(p).normal;
      outline = max(outline, pow(1.0 - abs(dot(normal, d)), 3.0));
      p += d * 4e-4;
      p += d * march_glass(p, d);
      let glass = glass_at(p);
      normal = -glass.normal;
      isWater = glass.room > -0.004 && density_at(p + glass.normal * 0.002) > WATER_EDGE;
    }
    p += d * 4e-4;
    if (isWater && solid) {
      let depth = march(p, d, true).distance;
      let pixel = shot.tanHalf * 2.0 / shot.size.y * distance(p, shot.eye);
      let bubbles = fizz_light(p, d, depth, pixel, true, false);
      shade = bubbles.r + bubbles.a * CLAY_WATER * clay_light(normal);
      break;
    }
    if (isWater) {
      // Go on behind the water.
      p += d * (march(p, d, true).distance + 4e-4);
    }
  }
  return vec3f(mix(foam.r + foam.a * shade, 0.6, 0.55 * outline));
}

@fragment
fn main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let mode = shot_mode_at(pixel.xy);
  if (mode != 0u) {
    var seen = vec3f(0);
    for (var i = 0; i < 2; i++) {
      let uv = (pixel.xy + (f32(i) - 0.5) * vec2f(0.5, 0.25)) / shot.size * vec2f(2, -2) + vec2f(-1, 1);
      let d = normalize(shot.forward + shot.tanHalf * (uv.x * shot.aspect * shot.right + uv.y * shot.up));
      let light = plain(d, mode == 1u);
      seen += 0.5 * vec3f(develop(light.r), develop(light.g), develop(light.b));
    }
    return vec4f(seen, 1);
  }
  // Eyes see fine changes of brightness, but not of colour. So only a part of the rays is followed in three colours. The others make
  // the brightness finer.
  var colour = vec3f(0);
  var brightness = 0.0;
  let middle = pixel.xy / shot.size * vec2f(2, -2) + vec2f(-1, 1);
  let straight = normalize(shot.forward + shot.tanHalf * (middle.x * shot.aspect * shot.right + middle.y * shot.up));
  let many = meets_foot(straight);
  let samples = i32(shot.samples) * select(1, FOOT_SAMPLES, many);
  let coloured = select(1, i32(shot.samples), many);
  for (var i = 0; i < samples; i++) {
    // Spread evenly over the pixel, and over the spectrum in another order.
    let shift = select(fract((f32(i) + 0.5) * vec2f(0.7548777, 0.5698403)) - 0.5, vec2f(0), samples == 1);
    let hue = select(fract((f32(i) + 0.5) * 0.6180340) - 0.5, 0.0, samples == 1);
    let uv = (pixel.xy + shift) / shot.size * vec2f(2, -2) + vec2f(-1, 1);
    let d = normalize(shot.forward + shot.tanHalf * (uv.x * shot.aspect * shot.right + uv.y * shot.up));
    let light = look(d, hue, i < coloured);
    let seen = vec3f(develop(light.r), develop(light.g), develop(light.b));
    let gray = dot(seen, LUMA);
    brightness += gray / f32(samples);
    if (i < coloured) {
      colour += (seen - gray) / f32(coloured);
    }
  }
  // A trace of noise hides steps in the dark, smooth background.
  let noise = hash1(u32(pixel.x) + u32(pixel.y) * 8192u) - 0.5;
  return vec4f(colour + brightness + noise / 255.0, 1);
}
