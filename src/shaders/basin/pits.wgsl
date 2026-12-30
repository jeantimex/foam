/*
 * Draws the bubbles that one can tell apart in the foam of the basin.
 *
 * Foam is a thick white layer of bubbles too fine to see (basinfoam.wgsl). Set into it are clear ones, from pinpricks to a
 * few large ones. Larger caps rise further above the film. packing.wgsl decides where they are.
 *
 * When:   while rendering, after the foam pass and before basinfoam.wgsl.
 * Input:  whitewater through domeList (compact.wgsl), depthTexture, normalTexture.
 * Output: domeTexture. xyz: normal of the cap. w: its rim radius in metres, 0 where there is none.
 */

/// All whitewater particles.
@group(0) @binding(1) var<storage, read> whitewater: array<Whitewater>;
/// Indices of the foam particles, one per instance.
@group(0) @binding(2) var<storage, read> domeList: array<u32>;
/// Distance along each pixel's ray to the first visible surface, metres.
@group(0) @binding(3) var depthTexture: texture_2d<f32>;
@group(0) @binding(4) var normalTexture: texture_2d<f32>;

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) middle: vec4f, // of the cap's rim, seen from the eye; radius of the rim in w; metres
  @location(1) @interpolate(flat) up: vec3f,
  @location(2) @interpolate(flat) sink: f32,
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> VertexOut {
  // Start outside the picture. Returning early then draws nothing.
  var out: VertexOut;
  out.position = vec4f(2, 2, 2, 1);

  let particle = whitewater[domeList[instance]];
  let radius = pit_radius(particle.bits);
  let place = project_point(particle.position); // pixel position, view depth
  let pixels = radius / (place.z * view.pixelSize);
  if (place.z < 0.1 || pixels < 0.4 || any(place.xy < vec2f(0)) || any(place.xy >= view.resolution)) {
    return out;
  }

  // Seat it on the surface that is drawn. If that is far away, something else is in front.
  let ray = pixel_ray(place.xy);
  let surface = view.eye + ray * textureLoad(depthTexture, vec2i(place.xy), 0).r;
  if (abs(surface.z - particle.position.z) > 2.2 * params.dx || distance(surface, particle.position) > 0.06) {
    return out;
  }
  let water = textureLoad(normalTexture, vec2i(place.xy), 0).xyz;
  out.up = normalize(vec3f(0, 0, 1) + 0.6 * water);
  out.middle = vec4f(surface - view.eye, radius);
  out.sink = cap_sink(radius);

  let corner = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  let at = place.xy + corner * (pixels * 1.1 + 1.0);
  // The larger of two bubbles wins.
  out.position = vec4f(at / view.resolution * vec2f(2, -2) + vec2f(-1, 1), 0.9 - 40.0 * radius, 1);
  return out;
}

@fragment
fn fs(in: VertexOut) -> @location(0) vec4f {
  let ray = pixel_ray(in.position.xy);
  let radius = in.middle.w;
  // The cap is the top of a larger sphere, most of which lies below the foam.
  let sphere = radius / sqrt(1.0 - in.sink * in.sink);
  let centre = in.middle.xyz - in.up * (in.sink * sphere);
  let along = dot(centre, ray);
  let beside = centre - ray * along;
  let chord = sphere * sphere - dot(beside, beside);
  if (chord > 0.0) {
    let n = (ray * (along - sqrt(chord)) - centre) / sphere;
    if (dot(n, in.up) > in.sink) {
      return vec4f(n, radius);
    }
  }
  discard;
  return vec4f(0);
}
