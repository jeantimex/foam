/*
 * Draws the glass: one pass follows a ray per pixel through glass and water (glassview.wgsl), a second smooths edges.
 */

import type { Draw, Gpu, Resources } from '../core/gpu';
import { DEGREE, toLinear } from '../core/math';
import type { Vec3 } from '../render/camera';
import { splitSlope } from '../ui/split';
import type { Pour } from './pour';
import { loadEnvironment, loadWood } from '../basin/environment';

const SHOT_BYTES = 128;
export const GLASS_FOV = 12.8 * DEGREE;
/** Narrow pictures keep this much width, so that the glass always fits. */
const NARROWEST = 9 / 16;

export interface GlassView {
  eye: Vec3;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

export class GlassPicture {
  /** Rays per pixel. */
  samples = 1;
  /** What is drawn to the right of the divider, an index of MODES in ui/views.ts, and where the divider stands from 0 to 1. */
  mode = 0;
  split = 0.53;
  private readonly shot = new Float32Array(SHOT_BYTES / 4);
  private readonly resources: Resources;
  private target?: GPUTexture;
  private depth?: GPUTexture;

  private constructor(
    private readonly gpu: Gpu,
    private readonly pour: Pour,
    private readonly context: GPUCanvasContext,
    environmentTexture: GPUTextureView,
    woodTexture: GPUTextureView,
    private readonly view: Draw,
    private readonly grains: Draw,
    private readonly smooth: Draw,
  ) {
    const sampler = (mode: GPUAddressMode) =>
      gpu.device.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        mipmapFilter: 'linear',
        addressModeU: mode,
        addressModeV: mode,
      });
    this.resources = {
      shot: gpu.uniform('shot', SHOT_BYTES),
      environmentTexture,
      woodTexture,
      wrapSampler: sampler('repeat'),
      linearSampler: sampler('clamp-to-edge'),
    };
  }

  static async create(gpu: Gpu, pour: Promise<Pour>, canvas: HTMLCanvasElement): Promise<GlassPicture> {
    const context = canvas.getContext('webgpu')!;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device: gpu.device, format });
    const [ready, environment, wood, view, grains, smooth] = await Promise.all([
      pour,
      loadEnvironment(gpu),
      loadWood(gpu),
      gpu.render(
        [
          'common',
          'records',
          'grid',
          'glassplace',
          'glassshape',
          'fizzrecords',
          'fizzgrid',
          'surroundings',
          'boards',
          'film',
          'watercontrols',
          'glassshot',
          'glassview',
        ],
        [{ format }],
      ),
      gpu.render(
        ['common', 'records', 'grid', 'glassplace', 'fizzrecords', 'film', 'glassshot', 'glassgrains'],
        [{ format }],
        {
          vs: 'vs',
          fs: 'fs',
          strip: true,
          depth: true,
        },
      ),
      gpu.render(['smooth'], [{ format }], { vs: 'vs', fs: 'fs' }),
    ]);
    return new GlassPicture(gpu, ready, context, environment, wood, view, grains, smooth);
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
      this.depth?.destroy();
      this.depth = gpu.device.createTexture({
        label: 'grainDepth',
        size: [width, height],
        format: 'depth32float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    }
    const aspect = width / height;
    shot.set([...camera.eye, GlassPicture.tanHalfHeight(aspect), ...camera.right, aspect]);
    shot.set([...camera.up, this.samples, ...camera.forward, pour.look.dispersion], 8);
    shot.set([width, height, pour.look.light, pour.foam.upperLight], 16);
    shot.set([this.mode, this.split * width, splitSlope(this.split, aspect), pour.water.particleSize], 20);
    shot.set([...pour.foam.color.map(toLinear), pour.foam.coverage, pour.foam.holds ? 1 : 0], 24);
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
    if (this.mode === 2 && this.split < 1) {
      this.paintGrains(encoder, resources);
    }
    paint(this.smooth, context.getCurrentTexture().createView());
    gpu.device.queue.submit([encoder.finish()]);
  }

  /** The particles of the water and the bubbles, on top of the outline of the glass. */
  private paintGrains(encoder: GPUCommandEncoder, resources: Resources): void {
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: resources.finishedTexture as GPUTextureView, loadOp: 'load' as const, storeOp: 'store' as const },
      ],
      depthStencilAttachment: {
        view: this.depth!.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      },
    });
    pass.setPipeline(this.grains.pipeline);
    this.gpu.bind(pass, this.grains, resources);
    pass.draw(4, this.pour.maxParticles + this.pour.quality.bubbles);
    pass.end();
  }
}
