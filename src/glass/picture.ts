/*
 * Draws the glass: one pass follows a ray per pixel through glass and water (glassview.wgsl), a second smooths edges.
 */

import type { Draw, Gpu, Resources } from '../core/gpu';
import { DEGREE } from '../core/math';
import type { Vec3 } from '../render/camera';
import type { Pour } from './pour';
import studioAddress from './studio.webp?url';

const SHOT_BYTES = 96;
export const GLASS_FOV = 12.8 * DEGREE;
/** Narrow pictures keep this much width, so that the glass always fits. */
const NARROWEST = 9 / 16;

/** Brightness of a full pixel in studio.webp. Its values are cube roots, which spend their 256 steps where eyes see them. */
const STUDIO_PEAK = 32;

/**
 * The studio around the glass: "Monochrome Studio 02" by Grzegorz Wronkowski from Poly Haven, in the public domain (CC0). A
 * photograph with its true brightness: the lamps are hundreds of times as bright as the walls.
 */
async function loadStudio(gpu: Gpu): Promise<GPUTextureView> {
  const response = await fetch(studioAddress);
  if (!response.ok) {
    throw new Error('The picture of the studio could not be loaded.');
  }
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })!;
  canvas.drawImage(bitmap, 0, 0);
  const { data } = canvas.getImageData(0, 0, width, height);

  // 9 bits of mantissa per colour and one common exponent: filterable everywhere, and a quarter of the size of floats.
  const packed = new Uint32Array(width * height);
  const linear = Array.from({ length: 256 }, (_, i) => (i / 255) ** 3 * STUDIO_PEAK);
  for (let i = 0; i < packed.length; i++) {
    const color = [0, 1, 2].map((c) => linear[data[i * 4 + c]!]!);
    const exponent = Math.max(-15, Math.floor(Math.log2(Math.max(...color, 1e-9))) + 1);
    const [r, g, b] = color.map((value) => Math.min(511, Math.round(value * 2 ** (9 - exponent))));
    packed[i] = (r! | (g! << 9) | (b! << 18) | ((exponent + 15) << 27)) >>> 0;
  }
  const texture = gpu.device.createTexture({
    label: 'studio',
    size: [width, height],
    format: 'rgb9e5ufloat',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  gpu.device.queue.writeTexture({ texture }, packed, { bytesPerRow: width * 4 }, [width, height]);
  return texture.createView();
}

export interface GlassView {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

export class GlassPicture {
  /** Rays per pixel, and how strongly colours part. */
  samples = 1;
  readonly look = { dispersion: 1, lamps: 1, sparkle: 1 };
  private readonly shot = new Float32Array(SHOT_BYTES / 4);
  private readonly resources: Resources;
  private target?: GPUTexture;

  private constructor(
    private readonly gpu: Gpu,
    private readonly pour: Pour,
    private readonly context: GPUCanvasContext,
    environmentTexture: GPUTextureView,
    private readonly view: Draw,
    private readonly smooth: Draw,
  ) {
    const sampler = (addressModeU: GPUAddressMode) =>
      gpu.device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU });
    this.resources = {
      shot: gpu.uniform('shot', SHOT_BYTES),
      environmentTexture,
      wrapSampler: sampler('repeat'),
      linearSampler: sampler('clamp-to-edge'),
    };
  }

  static async create(gpu: Gpu, pour: Promise<Pour>, canvas: HTMLCanvasElement): Promise<GlassPicture> {
    const context = canvas.getContext('webgpu')!;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device: gpu.device, format });
    const [ready, studio, view, smooth] = await Promise.all([
      pour,
      loadStudio(gpu),
      gpu.render(['common', 'records', 'grid', 'glassplace', 'glassshape', 'fizzgrid', 'glassview'], [{ format }]),
      gpu.render(['smooth'], [{ format }], { vs: 'vs', fs: 'fs' }),
    ]);
    return new GlassPicture(gpu, ready, context, studio, view, smooth);
  }

  static tanHalfHeight(aspect: number): number {
    return Math.tan(GLASS_FOV / 2) * Math.max(1, NARROWEST / aspect);
  }

  draw(camera: GlassView, waterMoved: boolean): void {
    const { gpu, context, pour, shot } = this;
    const { width, height } = context.canvas;
    if (this.target?.width !== width || this.target.height !== height) {
      this.target?.destroy();
      gpu.forgetBindGroups();
      this.target = gpu.device.createTexture({
        label: 'finished',
        size: [width, height],
        format: navigator.gpu.getPreferredCanvasFormat(),
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.resources.finishedTexture = this.target.createView();
    }
    const aspect = width / height;
    shot.set([...camera.eye, GlassPicture.tanHalfHeight(aspect), ...camera.right, aspect]);
    shot.set([...camera.up, this.samples, ...camera.forward, this.look.dispersion], 8);
    shot.set([width, height, this.look.lamps, this.look.sparkle], 16);
    gpu.device.queue.writeBuffer(this.resources.shot as GPUBuffer, 0, shot);

    const resources = { ...pour.resources, ...this.resources };
    const encoder = gpu.device.createCommandEncoder();
    if (waterMoved) {
      pour.surface(encoder);
    }
    const paint = (draw: Draw, view: GPUTextureView) => {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(draw.pipeline);
      gpu.bind(pass, draw, resources);
      pass.draw(3);
      pass.end();
    };
    paint(this.view, this.resources.finishedTexture as GPUTextureView);
    paint(this.smooth, context.getCurrentTexture().createView());
    gpu.device.queue.submit([encoder.finish()]);
  }
}
