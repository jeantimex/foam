/*
 * The colours of thin films, worked out from the wavelengths of light.
 */

/** Longest optical path covered by the table: 2 * n * thickness for an 1100 nm film of water */
export const MAX_PATH = 2 * 1.333 * 1100;
export const PATH_STEPS = 1024;

const gauss = (x: number, mean: number, below: number, above: number) =>
  Math.exp(-0.5 * ((x - mean) * (x < mean ? below : above)) ** 2);

/** CIE 1931 colour matching, fitted by Wyman, Sloan and Shirley (2013) */
function matching(l: number): [number, number, number] {
  return [
    0.362 * gauss(l, 442, 0.0624, 0.0374) +
      1.056 * gauss(l, 599.8, 0.0264, 0.0323) -
      0.065 * gauss(l, 501.1, 0.049, 0.0382),
    0.821 * gauss(l, 568.8, 0.0213, 0.0247) + 0.286 * gauss(l, 530.9, 0.0613, 0.0322),
    1.217 * gauss(l, 437, 0.0845, 0.0278) + 0.681 * gauss(l, 459, 0.0385, 0.0725),
  ];
}

function toLinearRgb([x, y, z]: number[]): [number, number, number] {
  return [
    3.2406 * x - 1.5372 * y - 0.4986 * z,
    -0.9689 * x + 1.8758 * y + 0.0415 * z,
    0.0557 * x - 0.204 * y + 1.057 * z,
  ];
}

/**
 * Colour of white light reflected by a film, by optical path difference.
 *
 * Light bounces off both faces. The front reflection flips phase, so the two
 * cancel when the path is a whole number of wavelengths: reflectance goes as
 * sin^2(pi * path / wavelength). Summed over the spectrum, that gives black for
 * the thinnest film, then silver, yellow, magenta, blue, green and so on.
 */
export function interferenceColor(path: number): [number, number, number] {
  const sum = [0, 0, 0];
  const white = [0, 0, 0];
  for (let l = 380; l <= 780; l += 5) {
    const m = matching(l);
    const r = Math.sin((Math.PI * path) / l) ** 2;
    for (let c = 0; c < 3; c++) {
      sum[c] += m[c] * r;
      white[c] += m[c];
    }
  }
  const scale = toLinearRgb(white);
  return toLinearRgb(sum).map((v, c) => Math.min(1, Math.max(0, v / scale[c]))) as [number, number, number];
}

/** The same colours as an sRGB-encoded RGBA strip for upload */
export function interferenceTable(): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(PATH_STEPS * 4);
  for (let i = 0; i < PATH_STEPS; i++) {
    const rgb = interferenceColor((i / (PATH_STEPS - 1)) * MAX_PATH);
    rgb.forEach((v, c) => {
      data[i * 4 + c] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
    });
    data[i * 4 + 3] = 255;
  }
  return data;
}
