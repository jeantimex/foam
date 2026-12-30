// Draw the actual solver and whitewater buffers as depth-tested discs.
@group(0) @binding(1) var<storage, read> particles: array<Particle>;
@group(0) @binding(2) var<storage, read> whitewater: array<Whitewater>;
@group(0) @binding(3) var normalTexture: texture_2d<f32>;

struct Grain {
  @builtin(position) position: vec4f,
  @location(0) corner: vec2f,
  @location(1) color: vec3f,
  @location(2) distance: f32,
}

@vertex
fn vs(@builtin(vertex_index) vertex: u32, @builtin(instance_index) i: u32) -> Grain {
  var out: Grain;
  out.position = vec4f(2, 2, 2, 1);
  var p: vec3f;
  var radius = params.dx * 0.23;
  if (i < params.maxParticles) {
    p = particles[i].position;
    if (p.x <= 0.0 || view.dropScale == 0.0) {
      return out;
    }
    out.color = vec3f(0.025, 0.29, 0.65);
  } else {
    let bubble = whitewater[i - params.maxParticles];
    if (bubble.life <= 0.0) {
      return out;
    }
    let kind = bubble.bits & 3u;
    p = bubble.position;
    radius *= 0.65;
    out.color = select(vec3f(0.19, 1.0, 0.76), vec3f(0.69, 0.88, 1.0), kind == 2u);
    if (kind == 0u) {
      out.color = vec3f(1.0, 0.32, 0.04);
    }
  }
  let point = project_point(p);
  if (point.z < 0.01) {
    return out;
  }
  out.distance = length(p - view.eye);
  out.corner = vec2f(f32(vertex & 1u), f32(vertex >> 1u)) * 2.0 - 1.0;
  let scale = select(view.dropScale, sqrt(view.foamCover), i >= params.maxParticles);
  let at = point.xy + out.corner * max(0.85, radius / (point.z * view.pixelSize)) * scale;
  out.position = vec4f(at / view.resolution * vec2f(2, -2) + vec2f(-1, 1), point.z / (point.z + 1.0), 1);
  return out;
}

@fragment
fn fs(in: Grain) -> @location(0) vec4f {
  let r2 = dot(in.corner, in.corner);
  if
    (r2 > 1.0
      || view_mode_at(in.position.xy) != 2.0
      || in.distance > textureLoad(normalTexture, vec2i(in.position.xy), 0).w)
  {
    discard;
  }
  return vec4f(in.color * (0.25 + 0.85 * sqrt(1.0 - r2) - 0.25 * in.corner.y), 1);
}
