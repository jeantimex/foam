// Diagnostic views share the first hit used for the foam and camera picking.
@group(0) @binding(1) var normalTexture: texture_2d<f32>;
@group(0) @binding(2) var depthTexture: texture_2d<f32>;

fn mesh_field(p: vec3f, isWater: bool) -> f32 {
  let world = p + TANK_ORIGIN;
  if (isWater) {
    return WATER_EDGE - water_density(world);
  }
  return min(sink_distance(world), world.z - GROUND);
}

fn inspect_view(pixel: vec4f) -> vec4f {
  let surface = textureLoad(normalTexture, vec2i(pixel.xy), 0);
  let particles = shot.mode == 2u;
  let distance = select(textureLoad(depthTexture, vec2i(pixel.xy), 0).r, surface.w, particles);
  if (distance >= FAR) {
    return select(vec4f(0.012, 0.016, 0.022, 1), vec4f(vec3f(0.13), 1), shot.mode == 1u);
  }
  let uv = pixel.xy / shot.resolution * vec2f(2, -2) + vec2f(-1, 1);
  let ray = normalize(shot.forward + shot.tanHalfHeight * (uv.x * shot.aspect * shot.right + uv.y * shot.up));
  let p = shot.eye + ray * distance;
  let water = !particles && surface.w > 0.5;
  let n = surface.xyz;
  let diffuse = 0.24 + 0.24 * n.z + 0.58 * max(dot(n, normalize(vec3f(-0.55, -0.25, 0.8))), 0.0);
  if (shot.mode == 4u) {
    let pixelWidth = 2.0 * shot.tanHalfHeight * distance / shot.resolution.y;
    return wireframe(p - TANK_ORIGIN, n, ray, pixelWidth, water);
  }
  if (shot.mode == 3u) {
    if (water) {
      let down = vec3f(0, 0, -1);
      let depth = min(hit_steel(p, down, FAR).distance, hit_ground(p, down));
      let tint = mix(vec3f(0.10, 0.76, 0.58), vec3f(0.008, 0.06, 0.27), smoothstep(0.0, 0.23, depth));
      return vec4f(tint * (0.4 + 0.6 * diffuse), 1);
    }
    let size = 2.0 * params.dx * vec3f(params.volumeSize);
    let wet = textureSampleLevel(volumeTexture, linearSampler, (p + n * params.dx - TANK_ORIGIN) / size, 0.0).g;
    return vec4f(mix(vec3f(0.075, 0.06, 0.05), vec3f(1.1, 0.34, 0.034), wet) * diffuse, 1);
  }
  if (particles) {
    return vec4f(vec3f(0.038, 0.051, 0.065) * diffuse, 1);
  }
  // Clay removes reflections and transparency to reveal the water silhouette.
  let shade = select(0.13, CLAY_WATER, water) * clay_light(n);
  let shadow = select(0.62, 1.0, hit_steel(p + n * 0.001, SUN, FAR).distance >= FAR);
  return vec4f(vec3f(shade * select(shadow, 1.0, water)), 1);
}
