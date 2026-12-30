/*
 * The floor around the basin: boards of walnut. One photograph of wood serves for all of them. Every board shows another
 * part of it, so the floor never repeats.
 */

/// Walnut, with the grain along its width.
@group(1) @binding(10) var woodTexture: texture_2d<f32>;

/// Length and width of a board, and size of the photograph, in metres.
const BOARD = vec2f(1.9, 0.19);
const WOOD_SIZE = 1.2;
/// The floor is darker than the photograph, and less red: steel mirrors it, and would look like copper.
const WOOD_TONE = vec3f(0.50, 0.51, 0.52);
/// Half the width of the gap between two boards.
const GAP = 0.0011;

/// Colour of the floor. `blur` is the size of what is seen as one point, in pixels of the photograph, as a power of two.
fn boards(p: vec3f, blur: f32) -> vec3f {
  let row = floor(p.y / BOARD.y);
  let along = p.x / BOARD.x + hash1(hash3(i32(row), 3, 71));
  let column = floor(along);
  let random = hash3(i32(row), i32(column), 72);
  let place = vec2f(hash1(random), hash1(random + 1u)) + p.xy / WOOD_SIZE;
  let photo = textureSampleLevel(woodTexture, wrapSampler, place, blur).rgb;
  let color = WOOD_TONE * mix(vec3f(dot(photo, vec3f(0.2126, 0.7152, 0.0722))), photo, 0.62);

  // Boards differ a little, and it is dark between them. From afar the gaps fade into the mean.
  let inBoard = vec2f(along - column, p.y / BOARD.y - row);
  let toEdge = min(inBoard, 1.0 - inBoard) * BOARD;
  let soft = exp2(blur) * WOOD_SIZE / 1024.0;
  let gap = clamp((GAP + 0.5 * soft - min(toEdge.x, toEdge.y)) / soft, 0.0, 1.0) * min(2.0 * GAP / soft, 1.0);
  return color * mix(0.78, 1.18, hash1(random + 2u)) * (1.0 - 0.8 * gap);
}
