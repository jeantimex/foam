// Keep the tap's distance field and material out of the original basin pipelines.
fn fixture_distance(origin: vec3f, dir: vec3f, limit: f32) -> f32 {
  return FAR;
}

fn fixture_normal(p: vec3f) -> vec3f {
  return vec3f(0);
}

fn fixture_light(world: vec3f, dir: vec3f, n: vec3f) -> vec3f {
  return vec3f(0);
}
