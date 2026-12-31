/*
 * Draws the single bubbles under the water of the tap, from the moment they enter the pool until their cap has come
 * through the surface. The haze of milk.wgsl only stands for the ones too small to see.
 *
 * When:   while rendering, after front.wgsl and before basinview.wgsl, which lays them under the reflections.
 * Output: risingTexture, a sum over all of them. a: how much each covers, less with depth. rgb: light times a.
 */

@group(0) @binding(1) var<storage, read> whitewater: array<Whitewater>;
/// Indices of foam and bubbles, one per instance.
@group(0) @binding(2) var<storage, read> foamList: array<u32>;
@group(0) @binding(3) var depthTexture: texture_2d<f32>;
@group(0) @binding(4) var normalTexture: texture_2d<f32>;
/// Gas on its way to the surface: radius cubed. Below zero while a cap comes through (packing.wgsl).
@group(0) @binding(5) var<storage, read> airVolume: array<f32>;

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) corner: vec2f,
  @location(1) @interpolate(flat) surface: f32, // from the eye to where its light leaves the water, metres
  @location(2) @interpolate(flat) strength: f32,
  @location(3) @interpolate(flat) pixels: f32,
  @location(4) @interpolate(flat) blur: f32, // width of its outline in pixels
}

/// Where light from a point under a level surface leaves the water on its way to the eye.
fn leaves_water(p: vec3f, level: f32) -> vec3f {
  let depth = level - p.z;
  let height = view.eye.z - level;
  let across = p.xy - view.eye.xy;
  let span = length(across);
  // Snell's law, by halving: the crossing lies between the straight line and the point above the bubble.
  var low = span * height / (height + depth);
  var high = span;
  for (var i = 0; i < 10; i++) {
    let x = 0.5 * (low + high);
    let above = x / sqrt(x * x + height * height);
    let below = (span - x) / sqrt((span - x) * (span - x) + depth * depth);
    if (above > 1.333 * below) {
      high = x;
    } else {
      low = x;
    }
  }
  return vec3f(view.eye.xy + across / max(span, 1e-5) * low, level);
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> VertexOut {
  // Start outside the picture. Returning early then draws nothing.
  var out: VertexOut;
  out.position = vec4f(2, 2, 2, 1);

  let index = foamList[instance];
  let particle = whitewater[index];
  let gas = airVolume[index];
  let radius = select(pow(max(gas, 0.0), 1.0 / 3.0), pit_radius(particle.bits), gas < 0.0);
  if (gas == 0.0 || radius == 0.0) {
    return out;
  }
  // One that waits at the surface hangs just below it.
  let level = params.jet.w;
  let p = vec3f(particle.position.xy, min(particle.position.z, level - radius));
  if (view.eye.z < level + 0.02) {
    return out;
  }
  var crossing = leaves_water(p, level);
  let first = project_point(crossing);
  if (first.z < 0.1 || any(first.xy < vec2f(0)) || any(first.xy >= view.resolution)) {
    return out;
  }
  // Waves shift what is seen through them.
  let depth = level - p.z;
  let normal = textureLoad(normalTexture, vec2i(first.xy), 0);
  if (normal.w > 0.5) {
    crossing += vec3f(clamp(normal.xy, vec2f(-0.5), vec2f(0.5)) * 0.25 * depth, 0);
  }
  let place = project_point(crossing);
  let under = distance(p, crossing);
  out.surface = distance(crossing, view.eye);
  out.pixels = radius / ((place.z + under / 1.333) * view.pixelSize);
  if (out.pixels < 0.5) {
    return out;
  }

  // Deep ones are out of focus.
  out.blur = 1.0 + min(28.0 * max(under - radius, 0.0), 1.2) * min(out.pixels, 5.0);

  // Rising bubbles are flattened and wobble.
  let id = whitewater_id(particle.bits);
  let phase = 6.2832 * hash1(id) + params.time * mix(14.0, 24.0, hash1(id + 1u));
  let flat = 0.2 * smoothstep(0.003, 0.009, radius);
  let shape = vec2f(1.0 + 0.5 * flat * (1.0 + 0.5 * sin(phase)), 1.0 - 0.6 * flat * (1.0 + 0.5 * sin(phase)));
  out.corner = (vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0) * (1.0 + out.blur / out.pixels);
  let at = place.xy + out.corner * shape * out.pixels;
  out.position = vec4f(at / view.resolution * vec2f(2, -2) + vec2f(-1, 1), 0.5, 1);
  out.strength =
    select(1.0, saturate(-gas), gas < 0.0) * exp(-13.0 * max(under - radius, 0.0)) * min(1.0, particle.life * 6.0);
  return out;
}

@fragment
fn fs(in: VertexOut) -> @location(0) vec4f {
  let r = length(in.corner);
  let cover = smoothstep(-0.5, 0.5, (1.0 - r) * in.pixels / in.blur);
  let pixel = vec2i(in.position.xy);
  // The tap, its jet and the rim of the basin stand in front.
  if
    (cover <= 0.0
      || textureLoad(normalTexture, pixel, 0).w < 0.5
      || abs(textureLoad(depthTexture, pixel, 0).r - in.surface) > 0.05)
  {
    discard;
  }
  let inside = min(r, 1.0);
  let n = view.right * in.corner.x - view.up * in.corner.y - view.forward * sqrt(1.0 - inside * inside);
  let out = reflect(pixel_ray(in.position.xy), n);
  // Beyond the critical angle air in water is a perfect mirror, which gives a bright ring. Through the middle one sees
  // the dark basin, as a slit, because the bright room is above and its reflection from the floor below.
  let ring = smoothstep(0.45, 0.85, inside);
  let slit = 1.0 - smoothstep(0.10, 0.42, abs(in.corner.y + 0.25 * in.corner.x * in.corner.x));
  let sky = smoothstep(-0.5, 0.8, out.z);
  let glint = pow(saturate(dot(n, normalize(vec3f(0.12, 0.42, 0.9)))), 70.0);
  let sharp = 1.0 / in.blur;
  let light =
    mix(0.40, mix(0.22, 0.86, sky) * (1.0 - 0.8 * slit * (1.0 - ring)), 0.35 + 0.65 * sharp) + 1.6 * glint * sharp;
  let alpha = (mix(0.30, 0.15, smoothstep(3.0, 12.0, in.pixels)) + 0.42 * ring + glint * sharp) * in.strength * cover;
  return vec4f(vec3f(1.0, 0.98, 0.94) * light, 1.0) * alpha;
}
