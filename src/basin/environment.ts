/*
 * Loads the pictures of the scene. The first is the surroundings: a photograph of a whole room with its true brightness, in
 * the Radiance format (.hdr). Everything in the scene is lit by it, and steel and water mirror it.
 *
 * It is "Brown Photostudio 02" by Sergej Majboroda from Poly Haven, in the public domain (CC0). It is turned so that its large
 * window lies where the sun of the scene stands (daylight.wgsl).
 *
 * The second is the wood of the floor: "Black Walnut Veneer 02" by Jenelle van Heerden from Poly Haven, CC0 as well.
 */

import type { Gpu } from '../core/gpu';
import address from './studio.hdr?url';
import woodAddress from './walnut.webp?url';

/** The 16-bit floating point number closest to a value that is not negative. */
function toHalf(value: number): number {
  if (value < 6.1e-5) {
    return Math.round(value * 2 ** 24);
  }
  const exponent = Math.min(Math.floor(Math.log2(value)), 15);
  const mantissa = Math.min(Math.round((value / 2 ** exponent - 1) * 1024), 1023);
  return ((exponent + 15) << 10) + mantissa;
}

/** Read the file into red, green and blue per pixel. Ours is stored without compression. */
function decode(file: Uint8Array): { width: number; height: number; pixels: Float32Array } {
  const header = new TextDecoder().decode(file.subarray(0, 200));
  const size = /-Y (\d+) \+X (\d+)\n/.exec(header);
  if (!size) {
    throw new Error('The picture of the surroundings cannot be read.');
  }
  const [height, width] = [Number(size[1]), Number(size[2])];
  const start = size.index + size[0].length;
  const pixels = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    // Three mantissas share one exponent.
    const scale = 2 ** (file[start + i * 4 + 3]! - 136);
    for (let c = 0; c < 3; c++) {
      pixels[i * 3 + c] = file[start + i * 4 + c]! * scale;
    }
  }
  return { width, height, pixels };
}

/** Half as wide and half as high: each pixel is the mean of four. */
function halve(pixels: Float32Array, width: number, height: number): Float32Array {
  const half = new Float32Array((width / 2) * (height / 2) * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) {
        const target = ((y >> 1) * (width / 2) + (x >> 1)) * 3 + c;
        half[target]! += pixels[(y * width + x) * 3 + c]! / 4;
      }
    }
  }
  return half;
}

/** Changes the photograph before it is used. */
export type Retouch = (pixels: Float32Array, width: number, height: number) => void;

/** Fetch the picture and upload it with smaller copies, which serve as blurred versions. */
export async function loadEnvironment(gpu: Gpu, retouch?: Retouch): Promise<GPUTextureView> {
  const response = await fetch(address);
  if (!response.ok) {
    throw new Error('The picture of the surroundings could not be loaded.');
  }
  let { width, height, pixels } = decode(new Uint8Array(await response.arrayBuffer()));
  retouch?.(pixels, width, height);
  const mipLevelCount = Math.log2(height) + 1;
  const texture = gpu.device.createTexture({
    label: 'environment',
    size: [width, height],
    mipLevelCount,
    format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });

  for (let mipLevel = 0; mipLevel < mipLevelCount; mipLevel++) {
    const halves = new Uint16Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      for (let c = 0; c < 3; c++) {
        halves[i * 4 + c] = toHalf(pixels[i * 3 + c]!);
      }
    }
    gpu.device.queue.writeTexture({ texture, mipLevel }, halves, { bytesPerRow: width * 8 }, [width, height]);
    if (height > 1) {
      pixels = halve(pixels, width, height);
      width /= 2;
      height /= 2;
    }
  }
  return texture.createView();
}

/** Fetch the picture of wood and upload it with smaller copies for the distance. */
export async function loadWood(gpu: Gpu): Promise<GPUTextureView> {
  const response = await fetch(woodAddress);
  if (!response.ok) {
    throw new Error('The picture of the floor could not be loaded.');
  }
  const file = await response.blob();
  const { width } = await createImageBitmap(file);
  const mipLevelCount = Math.log2(width) + 1;
  const texture = gpu.device.createTexture({
    label: 'wood',
    size: [width, width],
    mipLevelCount,
    format: 'rgba8unorm-srgb',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  await Promise.all(
    Array.from({ length: mipLevelCount }, async (_, mipLevel) => {
      const size = width >> mipLevel;
      const source = await createImageBitmap(file, { resizeWidth: size, resizeHeight: size, resizeQuality: 'high' });
      gpu.device.queue.copyExternalImageToTexture({ source }, { texture, mipLevel }, [size, size]);
    }),
  );
  return texture.createView();
}
