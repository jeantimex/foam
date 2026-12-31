/*
 * Draws every speck of foam in the basin as a soft disc that lies on the water. basinfoam.wgsl makes the white layer of it.
 *
 * When:   while rendering, after front.wgsl.
 * Input:  whitewater through foamList (compact.wgsl), depthTexture.
 * Output: foamTexture. r: how much foam is right here; specks that are close to
 *         each other melt together. g: how thick or thin it is just here compared to its
 *         surroundings, as a sum of lumps that drift with the foam. b: bright rims of tiny pores. a: their dark centres.
 */

/// All whitewater particles.
@group(0) @binding(1) var<storage, read> whitewater: array<Whitewater>;
/// Indices of foam and bubbles, one per instance.
@group(0) @binding(2) var<storage, read> foamList: array<u32>;
/// Distance along each pixel's ray to the first visible surface, metres.
@group(0) @binding(3) var depthTexture: texture_2d<f32>;

/// Radius of a speck, in metres.
const SPECK = 0.0066;
/// Share of the particles that carry a wide lump, and a small lump, and the radii of these in metres.
const WIDE_LUMPS = 0.022;
const SMALL_LUMPS = 0.16;
const WIDE_LUMP = 0.014;
const SMALL_LUMP = 0.0042;
/// Radius in metres of the largest pore, and share of the particles that have one.
const PORE = 1.37e-3;
const PORES = 0.92;

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) place: vec2f, // metres from the middle, along the water
  @location(1) @interpolate(flat) depth: f32, // along the viewing direction, metres
  @location(2) @interpolate(flat) strength: f32,
  @location(3) @interpolate(flat) lumps: vec2f, // height of its wide and of its small lump
  @location(4) @interpolate(flat) pore: f32, // radius of its pore, metres
  @location(5) @interpolate(flat) offset: vec2f, // centre of the smaller pore, metres
  @location(6) @interpolate(flat) cap: vec3f, // cap radius, spread and strength of the surrounding foam
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> VertexOut {
  // Start outside the picture. Returning early then draws nothing.
  var out: VertexOut;
  out.position = vec4f(2, 2, 2, 1);

  let particle = whitewater[foamList[instance]];
  let projected = project_point(particle.position); // pixel position, view depth
  if (projected.z < 0.1 || any(projected.xy < vec2f(-60)) || any(projected.xy > view.resolution + 60.0)) {
    return out;
  }
  let random = hash3(i32(whitewater_id(particle.bits)), 5, 23);
  // More of them stick out than are sunk in.
  let height = 1.5 * hash1(random + 2u) - 0.5;
  out.lumps = vec2f(2.8 * f32(hash1(random) < WIDE_LUMPS), 0.84 * f32(hash1(random + 1u) < SMALL_LUMPS)) * height;
  // Packing pushes fine foam out of the cap's footprint. Keep a soft layer
  // around its base, fading into the neighbouring specks over a few mm.
  let cap = select(0.0, pit_radius(particle.bits), (particle.bits & 3u) == 1u);
  let spread = min(1.65 * cap, max(0.002, WIDE_LUMP - cap));
  let backing = controls.backing * smoothstep(0.0, 0.0036, cap);
  out.cap = vec3f(cap, spread, backing);
  let radius = max(select(SPECK, WIDE_LUMP, out.lumps.x != 0.0), cap + spread);
  let corner = (vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0) * radius;
  out.place = corner;
  // Seen at a low angle the disc is flat.
  let flatness = vec2f(1.0, max(abs(pixel_ray(projected.xy).z), 0.15));
  let at = projected.xy + corner * flatness / (projected.z * view.pixelSize);
  out.position = vec4f(at / view.resolution * vec2f(2, -2) + vec2f(-1, 1), 0.5, 1);
  out.depth = projected.z;
  // It fades as its life runs out. Bubbles under water show less.
  out.strength = min(particle.life * 2.0, 1.0) * select(1.0, 0.5, (particle.bits & 3u) == 2u);

  if (params.outlet.w > 0.0) {
    out.strength *= 0.6 / TAP_PARCELS;
  }

  out.offset = (vec2f(hash1(random + 5u), hash1(random + 6u)) - 0.5) * SPECK;
  out.pore = select(0.0, PORE * mix(0.5, 1.0, hash1(random + 3u)), hash1(random + 4u) < PORES);
  return out;
}

struct SpeckOut {
  @location(0) foam: vec4f,
  @location(1) backing: f32,
}

@fragment
fn fs(in: VertexOut) -> SpeckOut {
  let away = length(in.place);
  let disc = max(1.0 - (away * away) / (WIDE_LUMP * WIDE_LUMP), 0.0);
  let small = max(1.0 - (away * away) / (SMALL_LUMP * SMALL_LUMP), 0.0);
  if (disc <= 0.0) {
    discard;
  }
  // Keep the wall at least a pixel wide. Fade the smaller cap independently
  // when its centre and rim can no longer be resolved together.
  let radius = max(in.pore, 1e-6);
  let second = 1.45 * length(in.place - in.offset);
  let size = in.pore / (in.depth * view.pixelSize) * select(1.0, 1.0 / 1.45, second < away);
  let d = min(away, second) / radius;
  let width = clamp(1.2 / max(size, 1.0), 0.44, 0.78);
  let pores = 1.0 - smoothstep(0.15, 0.94, d);
  let rim = 1.0 - smoothstep(0.0, width, abs(d - 0.96));
  let visible = smoothstep(0.85, 2.1, size);
  // Foam in front of the surface does not belong to it. What lies below it fades out.
  let surface = textureLoad(depthTexture, vec2i(in.position.xy), 0).r * dot(pixel_ray(in.position.xy), view.forward);
  let behind = in.depth - surface;
  let seen = select(exp(-max(behind - 0.024, 0.0) * 150.0), 0.0, behind < -0.03) * in.strength;
  let speck = max(1.0 - (away * away) / (SPECK * SPECK), 0.0);
  let foot = smoothstep(0.48 * in.cap.x, 0.90 * in.cap.x + 0.0001, away);
  let fade = 1.0 - smoothstep(0.12, 1.0, (away - in.cap.x) / max(in.cap.y, 1e-6));
  // The smallest pores share the film of their parent speck.
  var backing = in.cap.z * foot * fade;
  var flecks = vec2f(0);
  if (backing > 0.0) {
    // Small cells in the film travel with the cap. Lose the pores at a distance.
    let cell = 0.00125;
    let p = (in.place + in.offset) / cell;
    let tile = vec2i(floor(p));
    let seed = hash3(tile.x, tile.y, 13);
    let centre = 0.30 + 0.40 * vec2f(hash1(seed), hash1(seed + 1u));
    let r = mix(0.16, 0.38, hash1(seed + 2u));
    let dist = length(fract(p) - centre) / r;
    let resolve = smoothstep(1.0, 3.5, cell / (in.depth * view.pixelSize));
    flecks =
      vec2f(1.0 - smoothstep(0.0, 0.48, abs(dist - 1.0)), 0.68 * (1.0 - smoothstep(0.1, 1.0, dist)))
        * backing
        * resolve;
    backing *= 1.0 - 0.12 * flecks.y;
  }
  backing += controls.backing * 0.14 * in.pore / PORE * rim * visible;
  let lumps = in.lumps.x * disc * disc + in.lumps.y * small * small;
  return SpeckOut(vec4f(speck * speck, lumps, vec2f(rim, pores) * visible + flecks) * seen, backing * seen);
}
