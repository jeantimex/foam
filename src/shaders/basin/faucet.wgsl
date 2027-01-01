// A pull-down mixer in outlet-local coordinates. The arch is a half torus
// tangent to two vertical pipes. The second component selects the material.
fn lathe(p: vec3f, radius: f32, bottom: f32, top: f32, bevel: f32) -> f32 {
  let d = vec2f(length(p.xy) - radius, max(bottom - p.z, p.z - top)) + bevel;
  return length(max(d, vec2f(0))) + min(max(d.x, d.y), 0.0) - bevel;
}

fn fixture(p: vec3f) -> vec2f {
  let post = p - vec3f(0, 0.59, 0);
  let q = p.yz - vec2f(0.295, 0.225);
  let bend = length(vec2f(p.x, length(q) - 0.295)) - 0.041;
  var steel = max(bend, -q.y);
  steel = min(steel, lathe(post, 0.041, -0.12, 0.228, 0.0));
  steel = min(steel, lathe(post, 0.070, -0.668, -0.087, 0.005));
  steel = min(steel, lathe(post, 0.094, -0.677, -0.651, 0.006));
  steel = min(steel, lathe(post, 0.072, -0.137, -0.112, 0.002));
  // Cartridge and side lever.
  let lever = (post + vec3f(0, 0, 0.217)).yzx;
  steel = min(steel, lathe(lever, 0.053, 0.025, 0.119, 0.004));
  steel = min(steel, lathe(lever, 0.055, 0.122, 0.175, 0.006));
  steel = min(steel, lathe(post - vec3f(0.149, 0, 0), 0.013, -0.18, 0.043, 0.005));
  // Docking collar, spray head and dark aerator insert.
  steel = min(steel, lathe(p, 0.041, 0.155, 0.229, 0.0));
  steel = min(steel, lathe(p, 0.049, 0.145, 0.176, 0.003));
  steel = min(steel, lathe(p, 0.060 - 0.068 * p.z, 0.0, 0.141, 0.005));
  var rubber = lathe(p, 0.046, 0.132, 0.163, 0.001);
  rubber = min(rubber, lathe(p, 0.051, -0.005, 0.011, 0.002));
  rubber = min(rubber, lathe(lever, 0.05, 0.10, 0.14, 0.001));
  let button = vec3f(p.x, p.y + 0.052, max(abs(p.z - 0.078) - 0.022, 0.0));
  rubber = min(rubber, length(button * vec3f(1, 1.9, 1)) * 0.52 - 0.0085);
  return vec2f(min(steel, rubber), select(0.0, 1.0, rubber < steel));
}

fn fixture_distance(origin: vec3f, dir: vec3f, limit: f32) -> f32 {
  if (params.outlet.w == 0.0) {
    return FAR;
  }
  let p = origin - params.outlet.xyz;
  let bounds = box_range(p, inverse_of(dir), vec3f(-0.10, -0.08, -0.68), vec3f(0.18, 0.69, 0.57));
  var t = max(bounds.x, 0.0003);
  let end = min(limit, bounds.y);
  for (var i = 0; i < 80 && t < end; i++) {
    let d = fixture(p + t * dir).x;
    if (d < 0.00012) {
      return t;
    }
    t += d;
  }
  return FAR;
}

fn fixture_normal(p: vec3f) -> vec3f {
  // A loop, because compilers copy a function to every place that calls it, and this one is long.
  var n = vec3f(0);
  for (var i = 0u; i < 6u; i++) {
    let side = select(-1.0, 1.0, i < 3u) * vec3f(vec3u(i % 3u) == vec3u(0, 1, 2));
    n += side * fixture(p + 0.00015 * side).x;
  }
  return normalize(n);
}

// Brushed stainless steel. Integrate the rough reflection over the studio
// environment using mip levels, with a Schlick Fresnel term at grazing angles.
fn fixture_light(world: vec3f, dir: vec3f, n: vec3f) -> vec3f {
  let p = world - params.outlet.xyz;
  let rubber = fixture(p).y;
  let grain = fract(sin(dot(floor(p * vec3f(110, 110, 8000)), vec3f(1.53, 7.21, 0.17))) * 971.0) - 0.5;
  let roughness = mix(0.37 + 0.07 * grain, 0.65, rubber);
  let f0 = mix(vec3f(0.56, 0.57, 0.58), vec3f(0.04), rubber);
  let fresnel = f0 + (1.0 - f0) * pow(1.0 - saturate(dot(-dir, n)), 5.0);
  let r = reflect(dir, n);
  let brush = normalize(vec3f(0.001, 0, 1) - n * n.z);
  let width = roughness * roughness;
  let spec =
    0.5 * (surroundings(normalize(r + width * brush), roughness * 10.0) + surroundings(
      normalize(r - width * brush),
      roughness * 10.0,
    ));
  return fresnel * spec * (0.93 + grain * 0.08) + mix(vec3f(0.056), vec3f(0.012), rubber);
}
