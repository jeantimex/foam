/*
 * Lays the foam over the picture of the basin and turns light into colours for the screen. Last pass but one of a picture.
 *
 * Foam is a layer some millimetres thick, made of bubbles too fine to see, which is why it is white. Its thickness comes from the
 * flat map that also holds the foam together (raft.wgsl), so patches have round, closed edges from wherever one looks. Set
 * into it are clear bubbles (pits.wgsl). One looks through them at the water, so they are darker than the foam around them.
 */

/// The picture without foam, in linear light (basinview.wgsl).
@group(0) @binding(1) var lightTexture: texture_2d<f32>;
/// Normal of the water; w is 0 where there is none, otherwise 1 plus the share of sunlight (front.wgsl).
@group(0) @binding(2) var normalTexture: texture_2d<f32>;
/// Distance to the nearest surface along the ray, metres.
@group(0) @binding(3) var depthTexture: texture_2d<f32>;
/// Foam as soft specks, see specks.wgsl.
@group(0) @binding(4) var foamTexture: texture_2d<f32>;
/// Clear bubbles (pits.wgsl).
@group(0) @binding(5) var domeTexture: texture_2d<f32>;
/// Foam per area on the flat map, 1 = one closed layer.
@group(0) @binding(6) var<storage, read> foamLayers: array<f32>;
/// Strongest surrounding film. Overlapping small bubbles stay translucent.
@group(0) @binding(8) var backingTexture: texture_2d<f32>;

/// Light from foam that faces away from the window, and from foam that faces it. It scatters light so often that no part of
/// it is dark.
const FOAM_SHADE = vec3f(0.222, 0.225, 0.220);
const FOAM_LIT = vec3f(0.63, 0.663, 0.742);
/// Height of a thick layer in metres.
const FOAM_HEIGHT = 0.014;

/// The basin, seen from above, in coordinates of the tank (sink.wgsl). Thin water on the floor and in the chute holds no foam.
const ROOM_LOW = vec2f(-0.5544, -0.5307) - TANK_ORIGIN.xy;
const ROOM_HIGH = vec2f(0.507, 0.5307) - TANK_ORIGIN.xy;

/// Brightness on the screen for light of 2^-10, 2^-9.49 and so on: a curve like that of film, with strong contrast.
const FILM =
  array<f32, 32>(
    0,
    0.001,
    0.002,
    0.004,
    0.008,
    0.012,
    0.02,
    0.034,
    0.052,
    0.079,
    0.114,
    0.165,
    0.231,
    0.318,
    0.416,
    0.522,
    0.624,
    0.718,
    0.796,
    0.859,
    0.906,
    0.937,
    0.961,
    0.976,
    0.985,
    0.992,
    0.996,
    0.998,
    1,
    1,
    1,
    1,
  );

fn develop(light: f32) -> f32 {
  let place = clamp((log2(max(light, 1e-5)) + 10.0) * (63.0 / 32.0), 0.0, 30.999);
  let i = u32(place);
  var film = FILM;
  return mix(film[i], film[i + 1u], fract(place));
}

/// The blurred surroundings with cubic filtering. A bubble enlarges a few of their pixels so much that with linear filtering
/// the borders between them would show as thin lines.
fn soft_surroundings(direction: vec3f) -> vec3f {
  const LEVEL = 5u;
  let size = vec2f(textureDimensions(environmentTexture, LEVEL));
  let uv =
    vec2f(
      0.5 - atan2(direction.y, direction.x) / FULL_TURN,
      0.5 - asin(clamp(direction.z, -1.0, 1.0)) / (0.5 * FULL_TURN),
    );
  let place = uv * size - 0.5;
  let base = floor(place);
  let f = place - base;
  // Weights of a cubic B-spline, gathered into two linear lookups along each axis.
  let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  let w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  let w3 = f * f * f / 6.0;
  let w2 = 1.0 - w0 - w1 - w3;
  let low = (base - 0.5 + w1 / (w0 + w1)) / size;
  let high = (base + 1.5 + w3 / (w2 + w3)) / size;
  let share = w2 + w3;
  let level = f32(LEVEL);
  let top =
    mix(
      textureSampleLevel(environmentTexture, wrapSampler, low, level).rgb,
      textureSampleLevel(environmentTexture, wrapSampler, vec2f(high.x, low.y), level).rgb,
      share.x,
    );
  let bottom =
    mix(
      textureSampleLevel(environmentTexture, wrapSampler, vec2f(low.x, high.y), level).rgb,
      textureSampleLevel(environmentTexture, wrapSampler, high, level).rgb,
      share.x,
    );
  return mix(top, bottom, share.y);
}

/// Amount of foam at a place on the map (z) and its slope (xy), smooth from cell to cell.
fn foam_map(place: vec2f) -> vec3f {
  let spot = clamp(place / params.foamMapCell, vec2f(2), vec2f(params.foamMapSize) - 2.01);
  let cell = vec2i(spot);
  let f = spot - vec2f(cell) - 0.5;
  // Quadratic B-splines, their slopes, and their bend: what the two neighbours have more than the middle.
  let a = 0.5 * (0.5 - f) * (0.5 - f);
  let b = 0.75 - f * f;
  let c = 0.5 * (0.5 + f) * (0.5 + f);
  let weights = array(vec2f(0), a, b, c, vec2f(0));
  let slopes = array(vec2f(0), f - 0.5, -2.0 * f, f + 0.5, vec2f(0));
  let bends = array(a, b - 2.0 * a, a - 2.0 * b + c, b - 2.0 * c, c);
  var slope = vec2f(0);
  var amount = 0.0;
  var bend = 0.0;
  for (var i = 0; i < 25; i++) {
    let step = vec2i(i % 5, i / 5);
    let other = cell + step - 2;
    let layers = foamLayers[other.y * i32(params.foamMapSize.x) + other.x];
    let across = weights[step.x].x;
    let down = weights[step.y].y;
    slope += layers * vec2f(slopes[step.x].x * down, across * slopes[step.y].y);
    amount += layers * across * down;
    bend += layers * (bends[step.x].x * down + across * bends[step.y].y);
  }
  // The map is blurred, so foam reaches further on it than its bubbles do. Taking away the bend makes the edge steep again.
  return vec3f(slope / params.foamMapCell, max(amount - 0.7 * bend, 0.0));
}

/// Share of the light from the water that foam holds back. Thick foam is closed but not quite opaque. As it gets thinner, gaps
/// open between its specks and grow until only the specks are left, so that a patch wears through all over instead of
/// melting from its edge. `near` is the foam right here (specks.wgsl), 1 for a single speck, about 7 in a
/// closed layer.
fn covers(layers: f32, near: f32) -> f32 {
  return smooth_ramp(0.95, 4.0, near) * mix(0.44, 0.86, smooth_ramp(0.05, 1.1, layers));
}

/// The white of the fine foam at a place, with `foam` from foam_map. `lump` is how thick it is compared to its surroundings.
fn fine_foam(foam: vec3f, lump: f32, sunlit: f32) -> vec3f {
  // Height levels off as foam gets thicker, so patches are flat in the middle and round at the edge.
  let rising = FOAM_HEIGHT * 1.3 * exp(-1.3 * foam.z);
  let n = normalize(vec3f(-foam.xy * rising, 1.0));
  let light = 0.5 + 0.5 * dot(n, normalize(view.sunDirection + vec3f(0, 0, 0.6)));
  // Light sinks into thin foam, and comes back from thick foam.
  let thick = mix(0.29, 0.47, smooth_ramp(0.1, 1.6, foam.z)) + 0.44 * lump;
  let bright = smooth_ramp(0.55, 1.02, light) * mix(0.88, 1.0, sunlit) * max(thick, 0.0);
  return mix(FOAM_SHADE, FOAM_LIT, bright);
}

/// A clear bubble set into foam of the colour `white`, `bubble` is from pits.wgsl.
fn clear_bubble(
  bubble: vec4f,
  up: vec3f,
  ray: vec3f,
  water: vec3f,
  white: vec3f,
  pixels: f32,
  transmitted: vec3f,
  fine: vec3f,
) -> vec3f {
  let n = bubble.xyz;
  let radius = bubble.w;
  let sink = cap_sink(radius);
  // 0 in the middle, 1 at the rim.
  let level = n - up * dot(n, up);
  let cap = sqrt(1.0 - sink * sink);
  let away = clamp(length(level) / cap, 0.0, 1.0);

  // The water below lies in the shade of the foam, and its curved surface no longer mirrors the window as a whole.
  let calm = (water * 0.20 + white * 0.072) / (0.30 + dot(water, vec3f(0.3, 0.6, 0.1)));
  // Small caps transmit the local water colour through the thin film.
  let open = smooth_ramp(0.0010, 0.0045, radius);
  let base = mix(white * 0.36, calm, 0.9 * open);
  let floor = mix(transmitted, base, smoothstep(0.0010, 0.0026, radius));
  // The top of a submerged sphere is either its silhouette or the cut
  // by the foam plane. Find that boundary at this pixel's horizontal offset.
  let vertical = normalize(view.up - dot(view.up, ray) * ray);
  let horizontal = cross(ray, vertical);
  let x = dot(n, horizontal);
  let y = dot(n, vertical);
  let tilt = max(-dot(up, ray), 0.0);
  let height = dot(up, vertical);
  let norm = max(tilt * tilt + height * height, 1e-5);
  let plane = sink - x * dot(up, horizontal);
  let silhouette = sqrt(max(0.0, 1.0 - x * x));
  let cut = (plane * height + tilt * sqrt(max(0.0, norm * (1.0 - x * x) - plane * plane))) / norm;
  let upper = select(cut, silhouette, height * silhouette > plane);
  let large = smoothstep(0.0013, 0.0032, radius);
  let wall = mix(0.34 * smoothstep(0.2, 0.95, away), 0.08 * away, large);
  var color = mix(floor, white, wall);

  // The film mirrors the room, on both of its sides.
  let facing = clamp(-dot(n, ray), 0.0, 1.0);
  let mirror = min(1.2 * schlick(facing, 0.03), 0.12) * smooth_ramp(0.002, 0.006, radius);
  let room = min(soft_surroundings(reflect(ray, n)), vec3f(1.5));
  color = mix(color, room, mirror);

  // Leave a thin, translucent seam at the foot of the cap.
  let lip = smoothstep(mix(0.40, 0.74, large), 0.94, away);
  let wallLight = mix(max(white, floor) * 1.32, fine, large);
  color = mix(color, wallLight, lip * mix(1.0, controls.lowerLight, large));

  // A bright core with a softer shoulder, tapering towards the sides.
  let taper = smoothstep(0.0, 0.85, 1.0 - pow(abs(x - sink * dot(up, horizontal)) / cap, 2.0));
  let width = max(0.75, controls.arcWidth * pixels * mix(0.035, 0.11, taper));
  let depth = max(upper - y, 0.0) * pixels / cap;
  let band = (depth - 0.68 * width) / width;
  let arc = 0.78 * exp(-1.65 * band * band) + 0.22 * exp(-0.24 * band * band);
  color += (fine * 1.88 + room * 0.42) * arc * taper * large * controls.upperLight;
  // Soften the rim and fade subpixel bubbles.
  let edge = smooth_ramp(0.0, max(1.0, 0.13 * pixels), (1.0 - away) * pixels + 0.4);
  return mix(white, color, edge * min(pixels, 1.0));
}

/// From light to colours on the screen.
fn finish(light: vec3f, place: vec2f) -> vec4f {
  if (view_mode_at(place) == 1.0) {
    return vec4f(pow(clamp(light, vec3f(0), vec3f(1)), vec3f(1.0 / 2.2)), 1);
  }
  // Interleaved gradient noise hides steps between two brightnesses.
  let noise = (fract(52.9829189 * fract(dot(floor(place), vec2f(0.06711056, 0.00583715)))) - 0.5) / 255.0;
  return vec4f(vec3f(develop(light.r), develop(light.g), develop(light.b)) + noise, 1);
}

// A cap is analytic. Project a triangular lattice onto its curved surface,
// keeping only the outline when the triangles are smaller than a few pixels.
fn cap_wire(bubble: vec4f, surface: vec3f, pixels: f32) -> f32 {
  let up = normalize(vec3f(0, 0, 1) + 0.6 * surface);
  let x = normalize(cross(vec3f(0, 1, 0), up));
  let sink = cap_sink(bubble.w);
  let p = vec2f(dot(bubble.xyz, x), dot(bubble.xyz, cross(up, x))) / sqrt(1.0 - sink * sink);
  let grid = vec3f(p.y, 0.866 * p.x + 0.5 * p.y, 0.866 * p.x - 0.5 * p.y) * 2.0;
  let d = abs(grid - round(grid));
  let edge = min(d.x, min(d.y, d.z)) * 0.5 * pixels;
  let line = (1.0 - smoothstep(0.0, 1.0, edge)) * smoothstep(5.0, 10.0, pixels);
  let rim = 1.0 - smoothstep(0.0, 1.25, (1.0 - length(p)) * pixels);
  return max(line, rim * smoothstep(0.6, 2.5, pixels));
}

@fragment
fn main(@builtin(position) place: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(place.xy);
  let scene = textureLoad(lightTexture, pixel, 0);
  var light = scene.rgb;
  let mode = view_mode_at(place.xy);
  if (mode == 2.0 || mode == 3.0 || view.foamCover == 0.0) {
    return finish(light, place.xy);
  }
  let surface = textureLoad(normalTexture, pixel, 0);
  // Density changes where gaps open in the film. Keep the simulated cap
  // positions and sizes intact, even when scrubbing on a paused frame.
  let specks = textureLoad(foamTexture, pixel, 0) * view.foamCover;
  // The map knows nothing about height. The specks tell whether its foam is at this surface or above or below it.
  let backing = min(1.0, textureLoad(backingTexture, pixel, 0).r * view.foamCover);
  let here =
    min(1.0, sqrt(view.foamCover))
      * max(smooth_ramp(0.3, 0.9, specks.r), smoothstep(0.0, 0.4, backing))
      * smooth_ramp(0.35, 0.65, surface.z);
  let tapCap = params.outlet.w > 0.0 && textureLoad(domeTexture, pixel, 0).w > 0.0;
  if (surface.w > 0.5 && (here > 0.0 || tapCap)) {
    let ray = pixel_ray(place.xy);
    let away = textureLoad(depthTexture, pixel, 0).r;
    let point = view.eye + ray * away;
    if (any(point.xy < ROOM_LOW) || any(point.xy > ROOM_HIGH)) {
      return finish(light, place.xy);
    }
    let bubble = textureLoad(domeTexture, pixel, 0);
    if (tapCap && mode == 0.0) {
      // Clean water shows through a detached bubble. The two sides of the
      // film reflect the studio, with a bright seam at grazing angles.
      let facing = saturate(-dot(bubble.xyz, ray));
      let fresnel = 0.085 + 0.915 * pow(1.0 - facing, 3.8);
      let reflected = reflect(ray, bubble.xyz);
      let environment = min(surroundings(reflected, 1.5), vec3f(18));
      // Displace the transmitted image slightly towards the foot of the cap.
      let up = normalize(vec3f(0, 0, 1) + 0.6 * surface.xyz);
      let slope = bubble.xyz - up * dot(up, bubble.xyz);
      let pixels = bubble.w / (away * dot(ray, view.forward) * view.pixelSize);
      let offset = vec2f(dot(slope, view.right), -dot(slope, view.up)) * min(0.18 * pixels, 10.0);
      let sampleAt = clamp(vec2i(place.xy + offset), vec2i(0), vec2i(view.resolution) - 1);
      let water =
        select(light, textureLoad(lightTexture, sampleAt, 0).rgb, textureLoad(normalTexture, sampleAt, 0).w > 0.5);
      let air = smoothstep(0.25, 3.0, specks.r);
      let transmitted = mix(mix(light, water, 0.65), vec3f(0.64, 0.62, 0.58), 0.24 * air) * controls.bubbleTint;
      // Narrow meniscus at the base and a fine seam where adjacent normals meet.
      let foot = 1.0 - smoothstep(0.0, 0.24, dot(up, bubble.xyz) - cap_sink(bubble.w));
      let dx = textureLoad(domeTexture, pixel + vec2i(1, 0), 0);
      let dy = textureLoad(domeTexture, pixel + vec2i(0, 1), 0);
      let wall = 1.0 - min(dot(dx.xyz, bubble.xyz), dot(dy.xyz, bubble.xyz));
      let seam = max(foot, smoothstep(0.55, 1.2, wall) * smoothstep(3.0, 8.0, pixels));
      let strip = pow(saturate(dot(reflected, normalize(vec3f(-0.2, 0.45, 1)))), 100.0 / controls.arcWidth);
      let sun = mix(0.45, 1.0, saturate(surface.w - 1.0));
      let glass =
        mix(transmitted, environment * controls.upperLight, fresnel) + sun * (1.5 * strip * controls.upperLight + seam
          * controls.lowerLight
          * (0.85 + light));
      return finish(mix(light, glass, saturate(controls.opacity * view.foamCover)), place.xy);
    }
    if (mode == 4.0) {
      var line = scene.a;
      var n = surface.xyz;
      if (bubble.w > 0.0) {
        let pixels = bubble.w / (away * dot(ray, view.forward) * view.pixelSize);
        line = cap_wire(bubble, n, pixels);
        n = bubble.xyz;
      }
      let face = 0.17 * clay_light(n);
      let mesh = vec3f(mix(face, 1.65, line));
      let film = max(smoothstep(0.8, 3.0, specks.r), backing);
      return finish(mix(light, mesh, select(here * select(film, 1.0, bubble.w > 0.0), 1.0, tapCap)), place.xy);
    }
    let foam = foam_map(point.xy) * view.foamCover;
    if (mode == 1.0) {
      // Use the actual cap normals and the slope of the foam layer under them.
      let slope = foam.xy * FOAM_HEIGHT * 1.3 * exp(-1.3 * foam.z);
      let n = select(normalize(surface.xyz - vec3f(slope, 0)), bubble.xyz, bubble.w > 0.0);
      let film = max(covers(foam.z, specks.r), backing);
      let share = select(film, 1.0, bubble.w > 0.0);
      let relief = 1.0 + clamp(0.10 * specks.g + 0.12 * specks.b - 0.14 * specks.a, -0.22, 0.18);
      let clay = CLAY_FOAM * clay_light(n) * select(relief, 1.0, bubble.w > 0.0);
      return finish(mix(light, vec3f(clay), select(share * here, 1.0, tapCap)), place.xy);
    }
    let sunlit = clamp(surface.w - 1.0, 0.0, 1.0);

    // The layer keeps some light from the water beside it.
    let beside = foam_map(point.xy + normalize(view.sunDirection.xy) * 0.007).z * view.foamCover;
    let shadow = covers(beside, 7.0 * beside);
    light *= 1.0 - controls.shadow * shadow * here;

    let lump = clamp(specks.g, -0.8, 1.6);
    // Multiple layers fill in the shadows inside the smallest bubbles.
    let dense = smoothstep(0.85, 1.8, foam.z);
    // Bright reflections behind the film wash out its fine shadow detail.
    let backlit = smoothstep(0.15, 0.55, dot(light, vec3f(0.3, 0.6, 0.1)));
    // A shared wall stays bright even where neighbouring pore shadows overlap.
    let rim = specks.b / (1.0 + 0.75 * specks.b);
    let core = min(specks.a, 1.0) * (1.0 - 0.75 * rim);
    let scatter = fine_foam(foam, lump, sunlit) * mix(0.764, 0.933, dense);
    let filmTint = controls.filmTint * controls.filmBrightness;
    let filmLight = scatter * filmTint;
    let bubbleLight = scatter * controls.bubbleTint;
    var share = covers(foam.z + 0.15 * lump * smooth_ramp(0.1, 0.4, foam.z), specks.r);
    // A thin edge shows the water underneath. Deeper layers scatter more light.
    // Limit bright reflections so the rim remains brighter than the centre.
    let film = smoothstep(0.24, 1.18, foam.z);
    let through = min(light, scatter * mix(1.45, 1.0, film));
    let transmitted = mix(through, bubbleLight * 0.62, mix(0.08, 0.64, film));
    var color = mix(filmLight, transmitted, core) + bubbleLight * (0.44 * rim);
    color = mix(filmLight, color, controls.detail);
    // A dense bed of fine bubbles surrounds the cap and shows through its
    // lower seam. Keep the clear centre and the reflected arc separate.
    let milk = max(color, FOAM_LIT * filmTint * (0.82 + controls.detail * (0.30 * rim - 0.37 * core)));
    let bed = mix(color, milk, backing);
    if (bubble.w > 0.0) {
      let up = normalize(vec3f(0, 0, 1) + 0.6 * surface.xyz);
      let radius = bubble.w;
      let sink = cap_sink(radius);
      let cap = sqrt(1.0 - sink * sink);
      let pixels = radius / (away * dot(ray, view.forward) * view.pixelSize);
      color = clear_bubble(bubble, up, ray, light, bubbleLight, pixels, transmitted, color);
      color = mix(color, bubbleLight, 0.08 * dense + 0.10 * (1.0 - backlit));
      // A bubble is there as a whole, also where the foam around it ends. How well one sees it depends on the foam around its
      // middle: without any it is as clear as the water.
      let level = bubble.xyz - up * dot(bubble.xyz, up);
      let foot = smoothstep(0.68, 1.0, length(level) / cap) * (1.0 - smoothstep(-0.18, 0.12, dot(level, view.up)));
      color = mix(color, bed, foot * backing * 0.58);
      let middle = point.xy - level.xy / cap * radius;
      share = max(share * 0.5, 0.95 * smooth_ramp(0.08, 0.40, foam_map(middle).z * view.foamCover));
    } else {
      color = bed;
      share += (1.0 - share) * backing * 0.93;
    }
    light = mix(light, color, min(1.0, controls.opacity * share * here));
  }
  return finish(light, place.xy);
}
