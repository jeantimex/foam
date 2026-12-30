/// Direct output on devices with texture-formats-tier1. The block list also covers newly dry voxels.
@group(0) @binding(3) var surfaceOutput: texture_storage_3d<r16float, write>;

fn store_pair(voxel: vec3u, index: u32, pair: vec2f) {
  textureStore(surfaceOutput, voxel, vec4f(pair.x));
  textureStore(surfaceOutput, voxel + vec3u(1, 0, 0), vec4f(pair.y));
}
