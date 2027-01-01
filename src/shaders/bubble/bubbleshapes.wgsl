/*
 * Places films, small bubbles and drops in the picture. Needs bubblecamera.wgsl.
 */

/// Red: height of the water, green: closeness to a waterline, blue: height of passing waves alone.
@group(2) @binding(1) var waterMap: texture_2d<f32>;

/// Height, contact and wave height at a point on the water; zero outside the simulated area
fn waterAt(xz: vec2f) -> vec3f {
  let last = vec2f(textureDimensions(waterMap)) - 1.0;
  let p = (xz + scene.mode.z) / scene.mode.y;
  if (any(p < vec2f(0.0)) || any(p > last)) {
    return vec3f(0.0);
  }
  let base = min(floor(p), last - 1.0);
  let f = p - base;
  let i = vec2i(base);
  let a = mix(textureLoad(waterMap, i, 0).rgb, textureLoad(waterMap, i + vec2i(1, 0), 0).rgb, f.x);
  let b = mix(textureLoad(waterMap, i + vec2i(0, 1), 0).rgb, textureLoad(waterMap, i + vec2i(1, 1), 0).rgb, f.x);
  return mix(a, b, f.y);
}

struct FilmOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) thickness: f32,
  /// Above the waterline
  @location(3) height: f32,
  /// To the edge of a hole, if there is one; negative within it
  @location(4) edge: f32,
}

fn filmPoint(p: vec3f, n: vec3f, thickness: f32, edge: f32, small: f32) -> FilmOut {
  // The solver keeps the waterline at y = 0; ride up and down with the water here.
  // The crest is too narrow for the grid to sample evenly, so its height is added exactly.
  // The mirror image hangs from the same raised waterline.
  // Small bubbles have crests of their own height, and take it from the water as it is.
  let water = waterAt(p.xz);
  let lift = mix(scene.mode.w + water.z, water.x, small) * scene.screen.w;
  let world = vec3f(p.x, p.y + lift * exp(-p.y * 4.0), p.z);
  return FilmOut(scene.viewProj * vec4f(world, 1.0), world, n, thickness, p.y, edge);
}

@vertex
fn filmVertex(
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) thickness: f32,
  @location(3) edge: f32,
  @location(4) small: f32,
) -> FilmOut {
  return filmPoint(p, n, thickness, edge, small);
}

/// The same, shaded at every sample: small bubbles bend the whole room into a few pixels.
struct FoamOut {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(perspective, sample) world: vec3f,
  @location(1) @interpolate(perspective, sample) normal: vec3f,
  @location(2) @interpolate(perspective, sample) thickness: f32,
  @location(3) @interpolate(perspective, sample) height: f32,
  @location(4) @interpolate(perspective, sample) edge: f32,
}

@vertex
fn foamVertex(
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) thickness: f32,
  @location(3) edge: f32,
  @location(4) small: f32,
) -> FoamOut {
  let out = filmPoint(p, n, thickness, edge, small);
  return FoamOut(out.position, out.world, out.normal, out.thickness, out.height, out.edge);
}

struct DropOut {
  @builtin(position) position: vec4f,
  @location(0) world: vec3f,
  @location(1) across: vec2f,
}

/// A square around a drop, facing the eye
@vertex
fn dropVertex(@builtin(vertex_index) i: u32, @location(0) drop: vec4f) -> DropOut {
  let across = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0;
  // Drops wobble. Each has its own size, which here tells them apart.
  let own = fract(drop.w * 9173.0) * 6.2831853;
  let stretch = 1.0 + 0.3 * sin(own * 7.0 + scene.screen.z * 0.35 / drop.w);
  let axis = vec2f(cos(own), sin(own));
  let along = dot(across, axis) * axis;
  let shape = along * stretch + (across - along) / stretch;
  let world = drop.xyz + (scene.right.xyz * shape.x + scene.up.xyz * shape.y) * drop.w;
  return DropOut(scene.viewProj * vec4f(world, 1.0), world, across);
}

fn dropNormal(in: DropOut) -> vec3f {
  let toEye = normalize(scene.eye.xyz - in.world);
  return
    normalize(
      scene.right.xyz * in.across.x
        + scene.up.xyz * in.across.y
        + toEye * sqrt(max(1.0 - dot(in.across, in.across), 0.0)),
    );
}
