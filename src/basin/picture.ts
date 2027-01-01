/*
 * Draws the basin demo: light on the steel, sunlight through the water, and then the picture itself, in which every
 * pixel follows rays through the water (basinview.wgsl). Foam lies on top (basinfoam.wgsl).
 */

import type { Draw, Gpu, Kernel, Resources } from '../core/gpu';
import { linear } from '../core/gpu';
import { DEGREE } from '../core/math';
import { DEFAULTS, lightBlock, lookBlock } from '../settings';
import { loadEnvironment, loadWood } from './environment';
import { splitSlope } from '../ui/split';
import type { View } from './film';
import { BASIN_FACE_COUNT, FACE_COUNT, faceData } from './sink';
import { FOAM_SETTINGS, FOAM_SLOTS, TANK_ORIGIN, TANK_SIZE, type Tank } from './tank';

/** Vertical field of view of a wide picture. A narrow one keeps the width instead, up to a point. */
export const FIELD_OF_VIEW = 22.9 * DEGREE;
const WIDE = 16 / 9;

// The same as in faces.wgsl.
const BOUNCE_TILE = 48;
const PHOTON_TILE = 256;
const SHOT_BYTES = 112;

/** Passes of bounce.wgsl until its noise is gone, and how many are made per picture. */
const BOUNCE_PASSES = 96;
const BOUNCE_PASSES_PER_PICTURE = 8;

// Formats of the pictures in between, and places in `drawArgs`: see renderer.ts.
const HDR: GPUTextureFormat = 'rgba16float';
const VIEW_BYTES = 304;
const FOAM_ARGS = 16;
const DOMES_ARGS = 48;

/** Direction towards the sun, as in daylight.wgsl. */
const SUN = [0.19968, 0.84865, 0.48982] as const;

export class Picture {
  mode = 0;
  split = 0.36;
  /** Rays per pixel. */
  samples = 2;
  /** Distance between photons in metres. */
  photonSpacing = 0.004;

  private bouncePass = 0;
  private targets: Record<string, GPUTexture> = {};
  private targetSize = '';
  private readonly resources: Resources;
  private readonly shotBytes = new ArrayBuffer(SHOT_BYTES);

  private constructor(
    private readonly gpu: Gpu,
    private readonly tank: Tank,
    private readonly context: GPUCanvasContext,
    environmentTexture: GPUTextureView,
    woodTexture: GPUTextureView,
    private readonly bounce: Kernel,
    private readonly photons: Kernel,
    private readonly draws: Record<string, Draw>,
  ) {
    const { device } = gpu;
    const sampler = (addressMode: GPUAddressMode) =>
      device.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        mipmapFilter: 'linear',
        addressModeU: addressMode,
        addressModeV: addressMode,
      });
    const faces = faceData();
    this.resources = {
      shot: gpu.uniform('shot', SHOT_BYTES),
      view: gpu.uniform('view', VIEW_BYTES),
      faces: gpu.buffer('faces', faces.byteLength),
      bounceSums: gpu.buffer('bounceSums', FACE_COUNT * BOUNCE_TILE ** 2 * 16),
      photonSums: gpu.buffer('photonSums', FACE_COUNT * PHOTON_TILE ** 2 * 4),
      environmentTexture,
      woodTexture,
      wrapSampler: sampler('repeat'),
      linearSampler: sampler('clamp-to-edge'),
    };
    device.queue.writeBuffer(this.resources.faces as GPUBuffer, 0, faces);
  }

  static async create(gpu: Gpu, tank: Promise<Tank>, canvas: HTMLCanvasElement, isTap: boolean): Promise<Picture> {
    const fixture = isTap ? 'faucet' : 'noFixture';
    const context = canvas.getContext('webgpu')!;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device: gpu.device, format });
    const scene = ['common', 'records', 'grid', 'sink', 'faces', 'surroundings', 'boards', fixture, 'daylight'];
    const foam = ['common', 'view', 'records', 'grid', 'pitsize'];
    const sprite = { vs: 'vs', fs: 'fs', strip: true };
    // Foam adds up in colour, and keeps the nearest speck in alpha.
    const addKeepHighest: GPUBlendState = {
      color: { srcFactor: 'one', dstFactor: 'one' },
      alpha: { operation: 'max', srcFactor: 'one', dstFactor: 'one' },
    };
    const sum: GPUBlendComponent = { srcFactor: 'one', dstFactor: 'one' };
    const add: GPUBlendState = { color: sum, alpha: sum };
    const [ready, environment, wood, bounce, photons, ...draws] = await Promise.all([
      tank,
      loadEnvironment(gpu),
      loadWood(gpu),
      gpu.compute([...scene, 'bounce']),
      gpu.compute([...scene, 'refraction', 'tankwater', 'landing', 'photons']),
      gpu.render([...scene, 'refraction', 'tankwater', 'front'], [{ format: HDR }, { format: 'r32float' }]),
      gpu.render(
        [...foam, 'foamcontrols', 'specks'],
        [
          { format: HDR, blend: addKeepHighest },
          { format: 'r8unorm', blend: { color: addKeepHighest.alpha, alpha: addKeepHighest.alpha } },
        ],
        sprite,
      ),
      gpu.render([...foam, 'foamcontrols', 'pits'], [{ format: HDR }], {
        ...sprite,
        depth: true,
      }),
      gpu.render(
        [...scene, 'refraction', 'tankwater', 'steel', 'milk', 'watercontrols', 'wireframe', 'inspect', 'basinview'],
        [{ format: HDR }],
      ),
      gpu.render([...foam, 'sink', 'surroundings', 'foamcontrols', 'film', 'basinfoam'], [{ format }]),
      gpu.render(['smooth'], [{ format }], { vs: 'vs', fs: 'fs' }),
      gpu.render([...foam, 'grains'], [{ format: HDR }], { ...sprite, depth: true }),
      gpu.render([...foam, 'rising'], [{ format: HDR, blend: add }], sprite),
    ]);
    const names = ['front', 'foam', 'pits', 'look', 'finish', 'smooth', 'grains', 'rising'];
    const byName = Object.fromEntries(names.map((name, i) => [name, draws[i]!]));
    return new Picture(gpu, ready, context, environment, wood, bounce, photons, byName);
  }

  /** Photons along both sides of a window that covers the whole tank, seen from the sun. */
  private photonGrid(): [number, number] {
    // The axes of the window: `tangents` in daylight.wgsl.
    const level = Math.hypot(SUN[0], SUN[1]);
    const u = [-SUN[1] / level, SUN[0] / level, 0];
    const v = [-SUN[2] * u[1]!, SUN[2] * u[0]!, level];
    return [u, v].map((axis) => {
      const width = TANK_SIZE.reduce((sum, size, i) => sum + size * Math.abs(axis[i]!), 0);
      return Math.ceil(width / this.photonSpacing);
    }) as [number, number];
  }

  /** Tangent of half the vertical field of view for a shape of picture. */
  static tanHalfHeight(aspect: number): number {
    return Math.tan(FIELD_OF_VIEW / 2) * Math.max(1, Math.min(WIDE / aspect, 2.2));
  }

  private upload(camera: View, photonGrid: [number, number]): void {
    const { width, height } = this.context.canvas;
    const floats = new Float32Array(this.shotBytes);
    const ints = new Uint32Array(this.shotBytes);
    const aspect = width / height;
    floats.set([...camera.eye, Picture.tanHalfHeight(aspect), ...camera.right, aspect]);
    floats.set([...camera.up, this.photonSpacing, ...camera.forward], 8);
    ints[15] = this.samples;
    floats.set([width, height], 16);
    ints.set(
      [...photonGrid, this.tank.isTap ? BASIN_FACE_COUNT : FACE_COUNT, BASIN_FACE_COUNT, this.bouncePass, this.mode],
      18,
    );
    floats.set([this.split * width, splitSlope(this.split, aspect), this.tank.foam.coverage], 24);
    this.gpu.device.queue.writeBuffer(this.resources.shot as GPUBuffer, 0, this.shotBytes);
  }

  /** The same camera for the shaders of the sea, in the order of `View` in view.wgsl. Their origin is the tank's corner. */
  private uploadFoamView(camera: View): void {
    const { width, height } = this.context.canvas;
    const { time } = this.tank;
    const pixelSize = (2 * Picture.tanHalfHeight(width / height)) / height;
    const data = new Float32Array(VIEW_BYTES / 4);
    data.set([...camera.eye.map((p, i) => p - TANK_ORIGIN[i]!), time]);
    data.set([...camera.forward, this.mode, ...camera.right, pixelSize, ...camera.up, 0], 4);
    data.set([width, height, 0, 0, 0, this.tank.water.particleSize], 16);
    data.set([this.split * width, splitSlope(this.split, width / height)], 22);
    // Light of the same colour as in the sea, but from where the sun stands here.
    const foam = { ...FOAM_SETTINGS.foam, coverage: this.tank.foam.coverage };
    data.set([...lookBlock({ ...FOAM_SETTINGS, foam }), ...SUN, ...lightBlock(DEFAULTS).slice(3)], 40);
    this.gpu.device.queue.writeBuffer(this.resources.view as GPUBuffer, 0, data);
  }

  /** Create the pictures in between anew when the size changes. */
  private resize(): void {
    const { width, height } = this.context.canvas;
    if (this.targetSize === `${width}x${height}`) {
      return;
    }
    this.targetSize = `${width}x${height}`;
    Object.values(this.targets).forEach((texture) => texture.destroy());
    this.gpu.forgetBindGroups();
    const create = (label: string, format: GPUTextureFormat, divisor = 1) => {
      this.targets[label] = this.gpu.device.createTexture({
        label,
        size: [Math.ceil(width / divisor), Math.ceil(height / divisor)],
        format,
        usage:
          GPUTextureUsage.RENDER_ATTACHMENT |
          GPUTextureUsage.TEXTURE_BINDING |
          (label === 'depthTexture' ? GPUTextureUsage.COPY_SRC : 0),
      });
      this.resources[label] = this.targets[label]!.createView();
    };
    create('normalTexture', HDR);
    create('depthTexture', 'r32float');
    create('foamTexture', HDR);
    create('backingTexture', 'r8unorm');
    create('domeTexture', HDR);
    create('risingTexture', HDR);
    create('domesDepth', 'depth32float');
    create('lightTexture', HDR);
    create('finishedTexture', navigator.gpu.getPreferredCanvasFormat());
  }

  /** Read a single ray distance at gesture start, even at reduced resolution. */
  async pick(u: number, v: number): Promise<number> {
    const texture = this.targets.depthTexture!;
    const { device } = this.gpu;
    const pixel = device.createBuffer({ size: 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
      const x = Math.max(0, Math.min(texture.width - 1, Math.floor(u * texture.width)));
      const y = Math.max(0, Math.min(texture.height - 1, Math.floor(v * texture.height)));
      const encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({ texture, origin: [x, y] }, { buffer: pixel }, [1, 1]);
      device.queue.submit([encoder.finish()]);
      await pixel.mapAsync(GPUMapMode.READ);
      return new Float32Array(pixel.getMappedRange())[0]!;
    } finally {
      pixel.destroy();
    }
  }

  /** Record one pass that draws into `outputs`. */
  private pass(
    encoder: GPUCommandEncoder,
    draw: string,
    bindings: Resources,
    outputs: (string | GPUTextureView)[],
    options: { sprites?: number; depth?: string; instances?: number } = {},
  ): void {
    const { sprites, depth, instances } = options;
    const pass = encoder.beginRenderPass({
      colorAttachments: outputs.map((output) => ({
        view: typeof output === 'string' ? (this.resources[output] as GPUTextureView) : output,
        loadOp: instances ? ('load' as const) : ('clear' as const),
        storeOp: 'store' as const,
        clearValue: [0, 0, 0, 0],
      })),
      depthStencilAttachment: depth
        ? {
            view: this.resources[depth] as GPUTextureView,
            depthClearValue: 1,
            depthLoadOp: 'clear',
            depthStoreOp: 'discard',
          }
        : undefined,
    });
    pass.setPipeline(this.draws[draw]!.pipeline);
    this.gpu.bind(pass, this.draws[draw]!, bindings);
    if (instances) {
      pass.draw(4, instances);
    } else if (sprites === undefined) {
      pass.draw(3); // one triangle that covers the picture
    } else {
      pass.drawIndirect(this.tank.resources.drawArgs as GPUBuffer, sprites);
    }
    pass.end();
  }

  /** Whether the light on the steel is still being worked out. */
  get isSettling(): boolean {
    return this.bouncePass < BOUNCE_PASSES;
  }

  /** Improve the light on the steel. */
  private bounceLight(camera: View): void {
    const { gpu } = this;
    for (let i = 0; i < BOUNCE_PASSES_PER_PICTURE && this.isSettling; i++) {
      this.upload(camera, [0, 0]);
      const encoder = gpu.device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      gpu.run(pass, this.bounce, { ...this.tank.resources, ...this.resources }, linear(FACE_COUNT * BOUNCE_TILE ** 2));
      pass.end();
      gpu.device.queue.submit([encoder.finish()]);
      this.bouncePass++;
    }
  }

  /** Draw. `waterMoved` says that the particles have changed since the last picture. */
  draw(camera: View, waterMoved: boolean): void {
    const { gpu, tank } = this;
    this.resize();
    const resources: Resources = { ...tank.resources, ...this.resources };
    if (this.isSettling) {
      this.bounceLight(camera);
    }
    const photonGrid = this.photonGrid();
    this.upload(camera, photonGrid);
    this.uploadFoamView(camera);

    const encoder = gpu.device.createCommandEncoder();
    if (waterMoved) {
      tank.surface(encoder);
      encoder.clearBuffer(this.resources.photonSums as GPUBuffer);
      const pass = encoder.beginComputePass();
      gpu.run(pass, this.photons, resources, photonGrid);
      pass.end();
    }
    // The nearest surface, where foam is seen on it, and the clear bubbles in the foam.
    this.pass(encoder, 'front', resources, ['normalTexture', 'depthTexture']);
    if (tank.foam.coverage > 0 && (this.mode <= 1 || this.mode === 4 || this.split > 0)) {
      this.pass(encoder, 'foam', resources, ['foamTexture', 'backingTexture'], { sprites: FOAM_ARGS });
      this.pass(encoder, 'pits', resources, ['domeTexture'], { sprites: DOMES_ARGS, depth: 'domesDepth' });
    }
    if (tank.isTap && tank.foam.coverage > 0) {
      this.pass(encoder, 'rising', resources, ['risingTexture'], { sprites: FOAM_ARGS });
    }
    this.pass(encoder, 'look', resources, ['lightTexture']);
    if (this.mode === 2 && this.split < 1) {
      this.pass(encoder, 'grains', resources, ['lightTexture'], {
        instances: tank.maxParticles + (tank.foam.coverage > 0 ? FOAM_SLOTS : 0),
        depth: 'domesDepth',
      });
    }
    this.pass(encoder, 'finish', resources, ['finishedTexture']);
    this.pass(encoder, 'smooth', resources, [this.context.getCurrentTexture().createView()]);
    gpu.device.queue.submit([encoder.finish()]);
  }
}
