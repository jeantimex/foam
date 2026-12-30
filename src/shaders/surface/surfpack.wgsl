/// Fallback for devices that can sample r16float but cannot write it from a compute shader.
@group(0) @binding(3) var<storage, read_write> packedSurface: array<u32>;

fn store_pair(voxel: vec3u, index: u32, pair: vec2f) {
  packedSurface[index / 2u] = pack2x16float(pair);
}
