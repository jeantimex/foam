/*
 * The eye, or its mirror image in the water, and the settings of the bubbles' picture. Filled by bubble/picture.ts.
 * Places are those of the simulation (bubble/place.ts).
 */

struct Scene {
  viewProj: mat4x4f,
  eye: vec4f,
  /// x: 0 mesh, 1 clay, 2 thickness of the film. y: cell size of the water. z: half its width. w: height of still water
  /// where it touches a film.
  mode: vec4f,
  /// Axes of the camera. w holds the tangent of half the field of view along each.
  right: vec4f,
  up: vec4f,
  /// xy: size of the picture in pixels. z: seconds. w: -1 for the mirror image, otherwise 1.
  screen: vec4f,
  /// x: strength of the film's colours. y: brightness of the picture. z, w: divider, as in `Shot` of faces.wgsl.
  look: vec4f,
}

@group(2) @binding(0) var<uniform> scene: Scene;
