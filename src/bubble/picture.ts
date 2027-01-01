/*
 * Draws the soap bubbles. Basin, floor and water come from rays (bubbleview.wgsl) with the steel, the wood and the light
 * of the basin demo. The bubbles are meshes on top, drawn as thin films (bubblefilm.wgsl).
 */

import { loadEnvironment, loadWood } from '../basin/environment';
import { BASIN_FACE_COUNT, FACE_COUNT, faceData, MIDDLE } from '../basin/sink';
import { linear, type Draw, type Gpu, type Kernel, type Resources } from '../core/gpu';
import type { Camera } from '../render/camera';
import { splitSlope } from '../ui/split';
import { FilmStore, STRIDE, upload, type FilmDraw } from './filmbuffers';
import { createFloor, type Floor } from './floor';
import { FoamMesh } from './foammesh';
import { interferenceTable, PATH_STEPS } from './interference';
import { MAX_DROPS, MAX_IMPACTS } from './sim/spray';
import { CELL, CREST, HALF_WIDTH, type Water } from './sim/water';
import { BUBBLE_QUALITY, type World } from './sim/world';
import { eyeOf, tanHalfHeight, viewProjection } from './view';

// The same as in faces.wgsl.
const BOUNCE_TILE = 48;
const PHOTON_TILE = 256;
const SHOT_BYTES = 112;
/**
 * Outlet of the tap in the scene, in the middle of the basin's width. Its pipe stands on the floor behind the basin
 * (faucet.wgsl). No water runs.
 */
const OUTLET = [MIDDLE, 0.25, 0.42];
/** Size of `Params` in common.wgsl, and the place of `outlet` in it. */
const PARAMS_BYTES = 784;
const PARAM_OUTLET = 180;
const SCENE_FLOATS = 40;

/** Passes of bounce.wgsl until its noise is gone, and how many are made per picture. */
const BOUNCE_PASSES = 96;
const BOUNCE_PASSES_PER_PICTURE = 8;
/** Photons along both sides of the sunlit window, and metres between them. They cover SUN_WINDOW in bubbleplace.wgsl. */
const PHOTON_GRID = [660, 420] as const;
const PHOTON_SPACING = 0.002;
const SUN_MASK_SIZE = [1320, 840];

const HDR: GPUTextureFormat = 'rgba16float';
const PLAIN_DEPTH: GPUTextureFormat = 'depth24plus';
const SAMPLES = 4;

/** What is drawn to the right of the divider. */
export const VIEWS = ['Beauty', 'Clay', 'Mesh', 'Thickness'] as const;
/** For each of them, the number in bubblecamera.wgsl and the colour behind everything. */
const PLAIN = [
  { mode: 1, sky: [0.32, 0.32, 0.32, 1] },
  { mode: 1, sky: [0.32, 0.32, 0.32, 1] },
  { mode: 0, sky: [0.059, 0.094, 0.149, 1] },
  { mode: 2, sky: [0.063, 0.067, 0.082, 1] },
];

const FILM_LAYOUT: GPUVertexBufferLayout = {
  arrayStride: STRIDE * 4,
  attributes: [
    { shaderLocation: 0, offset: 0, format: 'float32x3' },
    { shaderLocation: 1, offset: 12, format: 'float32x3' },
    { shaderLocation: 2, offset: 24, format: 'float32' },
    { shaderLocation: 3, offset: 28, format: 'float32' },
    { shaderLocation: 4, offset: 32, format: 'float32' },
  ],
};
/** One square per drop. */
const DROP_LAYOUT: GPUVertexBufferLayout = {
  arrayStride: 16,
  stepMode: 'instance',
  attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }],
};
const FLOOR_LAYOUT: GPUVertexBufferLayout = {
  arrayStride: 8,
  attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }],
};

/** The ceiling of the room has lamps in the shape of triangles. Mirrored in a bubble they look like cracks in it. */
function hideLamps(pixels: Float32Array, width: number, height: number): void {
  for (let y = 0; y < height * 0.28; y++) {
    for (let x = 0; x < width; x++) {
      if (y > height * 0.18 && x > width * 0.14) {
        continue;
      }
      const i = (y * width + x) * 3;
      const k = 0.2 / Math.max(0.2, pixels[i], pixels[i + 1], pixels[i + 2]);
      for (let c = 0; c < 3; c++) {
        pixels[i + c] *= k;
      }
    }
  }
}

/** Mean over 3 x 3 points, the middle counting most */
function soften(from: Float32Array, size: number, rows: Float32Array, out: Float32Array): void {
  const last = size - 1;
  for (let r = 0; r < size; r++) {
    for (let c = 0, i = r * size; c < size; c++, i++) {
      rows[i] = (from[c > 0 ? i - 1 : i] + 2 * from[i] + from[c < last ? i + 1 : i]) / 4;
    }
  }
  for (let r = 0, i = 0; r < size; r++) {
    for (let c = 0; c < size; c++, i++) {
      out[i] = (rows[r > 0 ? i - size : i] + 2 * rows[i] + rows[r < last ? i + size : i]) / 4;
    }
  }
}

/** Wait for shaders, by name. */
async function allOf<T extends Record<string, Promise<Draw | Kernel>>>(wanted: T) {
  const ready = await Promise.all(Object.entries(wanted).map(async ([name, shader]) => [name, await shader]));
  return Object.fromEntries(ready) as { [Name in keyof T]: Awaited<T[Name]> };
}

type Shaders = ReturnType<typeof shaderParts>;
type Ready<Part extends keyof Shaders> = Awaited<ReturnType<Shaders[Part]>>;

/**
 * All shaders, in parts. Without `first` there is no picture. A slow driver needs seconds for each shader, so the other
 * parts wait until the bubbles are on the screen.
 */
function shaderParts(gpu: Gpu, format: GPUTextureFormat, lite: boolean) {
  const blend = (srcFactor: GPUBlendFactor, dstFactor: GPUBlendFactor): GPUBlendState => ({
    color: { srcFactor, dstFactor },
    alpha: { srcFactor, dstFactor },
  });
  const over = [{ format: HDR, blend: blend('one', 'one-minus-src-alpha') }];
  const basin = ['common', 'records', 'grid', 'sink', 'faces', 'surroundings', 'boards', 'faucet', 'daylight'];
  const room = [...basin, 'refraction', 'bubbleplace', 'bubblewater'];
  const scene = [...room, 'steel', 'bubblelight'];
  const films = [...scene, 'bubblecamera', 'bubbleshapes', 'bubblefilm'];
  const film = { buffers: [FILM_LAYOUT], samples: SAMPLES };
  const drop = { buffers: [DROP_LAYOUT], samples: SAMPLES, strip: true };

  const plain = (vs: string, fs: string, buffer: GPUVertexBufferLayout, options: object, mix?: GPUBlendFactor) =>
    gpu.render(
      ['bubblecamera', 'bubbleshapes', 'bubbleplain'],
      [
        {
          format,
          blend: mix && {
            color: { srcFactor: 'src-alpha', dstFactor: mix },
            alpha: { srcFactor: 'zero', dstFactor: 'one' },
          },
        },
      ],
      { vs, fs, buffers: [buffer], samples: SAMPLES, ...options },
    );
  // Bias pushes surfaces back, so that lines on them draw cleanly.
  const solid = { depth: { format: PLAIN_DEPTH, depthCompare: 'less-equal', depthBias: 2, depthBiasSlopeScale: 1.5 } };
  const lines = {
    lines: true,
    depth: { format: PLAIN_DEPTH, depthCompare: 'less-equal', depthWriteEnabled: false },
  };
  const through = { lines: true, depth: { ...lines.depth, depthCompare: 'always' } };
  const shade: GPUColorTargetState[] = [{ format: 'r8unorm', blend: blend('zero', 'src') }];

  const first = () =>
    allOf({
      mesh: gpu.compute(['bubblemesh']),
      bounce: gpu.compute([...basin, 'bounce']),
      photons: gpu.compute([...room, 'landing', 'bubblephotons']),
      look: gpu.render([...scene, 'bubbleview'], [{ format: HDR }, { format: 'r32float' }], {
        constants: lite ? { reflectionLimit: 8 } : undefined,
      }),
      film: gpu.render(films, over, { vs: 'filmVertex', fs: 'filmView', ...film }),
      shade: gpu.render([...basin, 'refraction', 'bubbleplace', 'bubbleshade'], shade, {
        vs: 'sunVertex',
        fs: 'sunFragment',
        buffers: [FILM_LAYOUT],
      }),
      join: gpu.render(['bubblecamera', 'bubblejoin'], [{ format: HDR }]),
      glow: gpu.render(['bubbleglow'], [{ format: HDR }]),
      finish: gpu.render(['bubblefinish'], [{ format }]),
    });

  const drops = () =>
    allOf({
      drops: gpu.render(films, over, { vs: 'dropVertex', fs: 'dropView', ...drop }),
      ripples: gpu.render(['bubblecamera', 'bubbleripples'], [{ format: HDR, blend: blend('one', 'one') }], {
        vs: 'rippleVertex',
        fs: 'rippleFragment',
        buffers: [DROP_LAYOUT],
        strip: true,
      }),
    });
  const foam = () => allOf({ foam: gpu.render(films, over, { vs: 'foamVertex', fs: 'foamView', ...film }) });
  const views = () =>
    allOf({
      compare: gpu.render(['bubblecamera', 'bubblecompare'], [{ format }]),
      plainWater: plain('floorVertex', 'waterFragment', FLOOR_LAYOUT, solid),
      plainGrid: plain('floorVertex', 'gridFragment', FLOOR_LAYOUT, lines, 'one-minus-src-alpha'),
      plainFilm: plain('filmVertex', 'clayFragment', FILM_LAYOUT, solid),
      clayEdges: plain('filmVertex', 'edgeFragment', FILM_LAYOUT, lines, 'one-minus-src-alpha'),
      meshEdges: plain('filmVertex', 'edgeFragment', FILM_LAYOUT, through, 'one'),
      plainDrops: plain('dropVertex', 'dropFragment', DROP_LAYOUT, { strip: true, depth: { format: PLAIN_DEPTH } }),
    });
  return { first, drops, foam, views };
}

export class BubblePicture {
  /** What is drawn to the right of the divider, an index of VIEWS, and where the divider stands from 0 to 1. */
  mode = 0;
  split = 0.5;
  /** Rays per pixel for the basin and the water. */
  samples = 4;
  /** Active bubble triangles, counted once across all rendering passes. */
  triangleCount = 0;
  /** Brightness, and strength of the films' colours. */
  readonly look = { light: 1, colors: 1 };

  /** Whether all shaders are there. Until then drops, fine rings and the plain views are missing. */
  isComplete = false;

  /** Shaders that arrive after the first picture. */
  private late: { [Part in 'drops' | 'foam' | 'views']?: Ready<Part> } = {};
  private bouncePass = 0;
  private targetSize = '';
  private targets: GPUTexture[] = [];
  private readonly textures: Record<'waterMap' | 'waterShape', GPUTexture>;
  /** For the mirror image: no steel stands in front of it. */
  private readonly nowhere: GPUTextureView;
  private readonly resources: Resources;
  /** The camera, and its mirror image in the water. */
  private readonly eyes: [GPUBuffer, GPUBuffer];
  private readonly films: FilmStore;
  private readonly foamMesh: FoamMesh;
  private readonly foam: FilmDraw;
  private readonly drops: GPUBuffer;
  private readonly impacts: GPUBuffer;
  private readonly floor: Floor;
  private readonly rows: Float32Array;
  private readonly smoothed: Float32Array;
  private readonly shape: Float32Array<ArrayBuffer>;
  private readonly map: Float32Array<ArrayBuffer>;

  private constructor(
    private readonly gpu: Gpu,
    private readonly world: World,
    private readonly context: GPUCanvasContext,
    environmentTexture: GPUTextureView,
    woodTexture: GPUTextureView,
    private readonly draws: Ready<'first'>,
    private readonly shaders: Shaders,
  ) {
    const { device } = gpu;
    const { size } = world.water;
    const { TEXTURE_BINDING, COPY_DST, RENDER_ATTACHMENT } = GPUTextureUsage;
    const texture = (label: string, format: GPUTextureFormat, dimensions: number[], usage: number) =>
      device.createTexture({ label, size: dimensions, format, usage: usage | TEXTURE_BINDING });
    this.textures = {
      waterMap: texture('waterMap', 'rgba32float', [size, size], COPY_DST),
      waterShape: texture('waterShape', 'rgba32float', [size, size], COPY_DST),
    };
    const nowhere = texture('nowhere', 'r32float', [1, 1], COPY_DST);
    this.nowhere = nowhere.createView();
    device.queue.writeTexture({ texture: nowhere }, new Float32Array([1e9]), {}, [1, 1]);
    const interference = texture('interference', 'rgba8unorm-srgb', [PATH_STEPS, 1], COPY_DST);
    device.queue.writeTexture({ texture: interference }, interferenceTable(), {}, [PATH_STEPS, 1]);

    const sampler = (mode: GPUAddressMode) =>
      device.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        mipmapFilter: 'linear',
        addressModeU: mode,
        addressModeV: mode,
      });
    const { rippleSize, foamRings } = BUBBLE_QUALITY[world.detail];
    const faces = faceData();
    this.resources = {
      params: gpu.uniform('params', PARAMS_BYTES),
      shot: gpu.uniform('shot', SHOT_BYTES),
      faces: gpu.buffer('faces', faces.byteLength),
      bounceSums: gpu.buffer('bounceSums', FACE_COUNT * BOUNCE_TILE ** 2 * 16),
      photonSums: gpu.buffer('photonSums', FACE_COUNT * PHOTON_TILE ** 2 * 4),
      environmentTexture,
      woodTexture,
      wrapSampler: sampler('repeat'),
      linearSampler: sampler('clamp-to-edge'),
      waterMap: this.textures.waterMap.createView(),
      waterShape: this.textures.waterShape.createView(),
      interferenceTexture: interference.createView(),
      rippleMap: texture('rippleMap', HDR, [rippleSize, rippleSize], RENDER_ATTACHMENT).createView(),
      sunMask: texture('sunMask', 'r8unorm', SUN_MASK_SIZE, RENDER_ATTACHMENT).createView(),
    };
    device.queue.writeBuffer(this.resources.faces as GPUBuffer, 0, faces);
    // A tap takes the place of the chute. The last number only has to be more than 0.
    const params = new Float32Array(PARAMS_BYTES / 4);
    params.set([...OUTLET, 1], PARAM_OUTLET);
    device.queue.writeBuffer(this.resources.params as GPUBuffer, 0, params);
    this.eyes = [gpu.uniform('scene', SCENE_FLOATS * 4), gpu.uniform('mirroredScene', SCENE_FLOATS * 4)];

    this.films = new FilmStore(device);
    this.foamMesh = new FoamMesh(foamRings);
    const { VERTEX, INDEX } = GPUBufferUsage;
    const { input, normals, vertexCount, triangles, edges } = this.foamMesh;
    this.resources.foamInput = gpu.buffer('foamInput', input.byteLength);
    this.resources.domeNormals = upload(device, normals, GPUBufferUsage.STORAGE);
    const vertices = gpu.buffer('foamVertices', vertexCount * STRIDE * 4, VERTEX);
    this.resources.foamVertices = vertices;
    this.foam = {
      vertices,
      triangles: upload(device, triangles, INDEX),
      edges: upload(device, edges, INDEX),
      triangleCount: triangles.length,
      edgeCount: edges.length,
    };
    this.drops = gpu.buffer('drops', MAX_DROPS * 16, VERTEX);
    this.impacts = gpu.buffer('impacts', MAX_IMPACTS * 16, VERTEX);
    this.floor = createFloor(device);
    this.rows = new Float32Array(size * size);
    this.smoothed = new Float32Array(size * size);
    this.shape = new Float32Array(size * size * 4);
    this.map = new Float32Array(size * size * 4);
  }

  static async create(gpu: Gpu, world: World, canvas: HTMLCanvasElement): Promise<BubblePicture> {
    const context = canvas.getContext('webgpu')!;
    const format = navigator.gpu.getPreferredCanvasFormat();
    context.configure({ device: gpu.device, format });
    const parts = shaderParts(gpu, format, world.detail === 'lite');
    const [environment, wood, draws] = await Promise.all([
      loadEnvironment(gpu, hideLamps),
      loadWood(gpu),
      parts.first(),
    ]);
    return new BubblePicture(gpu, world, context, environment, wood, draws, parts);
  }

  /** Compile the shaders that the first picture can do without. Calls `changed` whenever some are ready. */
  async complete(changed: () => void): Promise<void> {
    this.gpu.inBackground = true;
    this.late.drops = await this.shaders.drops();
    changed();
    this.late.views = await this.shaders.views();
    changed();
    this.late.foam = await this.shaders.foam();
    changed();
    this.isComplete = true;
  }

  /** Whether the light on the steel is still being worked out. */
  get isSettling(): boolean {
    return this.bouncePass < BOUNCE_PASSES;
  }

  /** Create the pictures in between anew when the size changes. */
  private resize(): void {
    const { width, height } = this.context.canvas;
    if (this.targetSize === `${width}x${height}`) {
      return;
    }
    this.targetSize = `${width}x${height}`;
    this.targets.forEach((texture) => texture.destroy());
    this.targets = [];
    this.gpu.forgetBindGroups();
    const create = (label: string, format: GPUTextureFormat, sampleCount = 1, divisor = 1) => {
      const texture = this.gpu.device.createTexture({
        label,
        size: [Math.ceil(width / divisor), Math.ceil(height / divisor)],
        format,
        sampleCount,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | (sampleCount === 1 ? GPUTextureUsage.TEXTURE_BINDING : 0),
      });
      this.targets.push(texture);
      this.resources[label] = texture.createView();
    };
    const format = navigator.gpu.getPreferredCanvasFormat();
    create('basinTexture', HDR);
    create('steelDistance', 'r32float');
    create('mirrorTexture', HDR);
    create('filmTexture', HDR);
    create('filmSamples', HDR, SAMPLES);
    create('sharpTexture', HDR);
    create('glowTexture', HDR, 1, 4);
    create('plainTexture', format);
    create('plainSamples', format, SAMPLES);
    create('plainDepth', PLAIN_DEPTH, SAMPLES);
  }

  private uploadShot(camera: Camera): void {
    const { width, height } = this.context.canvas;
    const bytes = new ArrayBuffer(SHOT_BYTES);
    const [floats, ints] = [new Float32Array(bytes), new Uint32Array(bytes)];
    const aspect = width / height;
    floats.set([...camera.eye, tanHalfHeight(aspect), ...camera.right, aspect]);
    floats.set([...camera.up, PHOTON_SPACING, ...camera.forward], 8);
    ints[15] = this.samples;
    floats.set([width, height], 16);
    ints.set([...PHOTON_GRID, BASIN_FACE_COUNT, BASIN_FACE_COUNT, this.bouncePass], 18);
    this.gpu.device.queue.writeBuffer(this.resources.shot as GPUBuffer, 0, bytes);
  }

  private uploadEyes(camera: Camera): void {
    const { width, height } = this.context.canvas;
    const { queue } = this.gpu.device;
    const aspect = width / height;
    const view = eyeOf(camera);
    const tan = tanHalfHeight(aspect);
    const data = new Float32Array(SCENE_FLOATS);
    data.set(viewProjection(view, aspect));
    data.set([...view.eye, 0, PLAIN[this.mode].mode, CELL, HALF_WIDTH, CREST], 16);
    data.set([...view.right, tan * aspect, ...view.up, tan], 24);
    data.set([width, height, this.world.time, 1], 32);
    data.set([this.look.colors, this.look.light, this.split * width, splitSlope(this.split, aspect)], 36);
    queue.writeBuffer(this.eyes[0], 0, data);
    // Seen in the water, everything is upside down: flip y in the world, the eye and the upward axis.
    for (const i of [4, 5, 6, 7, 17, 29, 35]) {
      data[i] = -data[i];
    }
    queue.writeBuffer(this.eyes[1], 0, data);
  }

  private uploadWater({ size, height: raw, contact, rest }: Water): void {
    const { map } = this;
    for (let i = 0; i < raw.length; i++) {
      map[i * 4] = raw[i];
      map[i * 4 + 1] = contact[i];
      map[i * 4 + 2] = raw[i] - rest[i];
    }
    const layout = { bytesPerRow: size * 16 };
    this.gpu.device.queue.writeTexture({ texture: this.textures.waterMap }, map, layout, [size, size]);

    // Light bends with the slope, so steps between grid points that no eye would see in the surface itself
    // draw a mesh on the floor. Smooth them out.
    const { rows, smoothed: height } = this;
    soften(raw, size, rows, height);
    // Each pass reads all the rows before writing its result, so the second can reuse the first's output.
    soften(height, size, rows, height);
    const { shape } = this;
    for (let r = 0; r < size; r++) {
      const [up, down] = [Math.max(r - 1, 0), Math.min(r + 1, size - 1)];
      for (let c = 0; c < size; c++) {
        const [left, right] = [Math.max(c - 1, 0), Math.min(c + 1, size - 1)];
        const i = r * size + c;
        shape[i * 4] = height[i];
        shape[i * 4 + 1] = (height[r * size + right] - height[r * size + left]) / (2 * CELL);
        shape[i * 4 + 2] = (height[down * size + c] - height[up * size + c]) / (2 * CELL);
      }
    }
    this.gpu.device.queue.writeTexture({ texture: this.textures.waterShape }, shape, layout, [size, size]);
  }

  /** Send everything that moves to the GPU. Returns the large films, whole and bursting. */
  private uploadWorld(): FilmDraw[] {
    const { films, bursts, water, spray, foam, time } = this.world;
    const { queue } = this.gpu.device;
    this.uploadWater(water);
    this.films.keep([...films, ...bursts.map((burst) => burst.film)]);
    this.triangleCount = this.foamMesh.update(foam.bubbles, time);
    queue.writeBuffer(this.resources.foamInput as GPUBuffer, 0, this.foamMesh.input, 0, this.foamMesh.inputLength);
    queue.writeBuffer(this.drops, 0, spray.drops, 0, spray.count * 4);
    if (spray.impactCount) {
      queue.writeBuffer(this.impacts, 0, spray.impacts, 0, spray.impactCount * 4);
    }
    return [
      ...films.map((film) => this.films.sync(film)),
      ...bursts.map((burst) => this.films.sync(burst.film, burst)),
    ];
  }

  /** Improve the light on the steel. */
  private bounceLight(camera: Camera): void {
    const { gpu } = this;
    for (let i = 0; i < BOUNCE_PASSES_PER_PICTURE && this.isSettling; i++) {
      this.uploadShot(camera);
      const encoder = gpu.device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      gpu.run(pass, this.draws.bounce, this.resources, linear(BASIN_FACE_COUNT * BOUNCE_TILE ** 2));
      pass.end();
      gpu.device.queue.submit([encoder.finish()]);
      this.bouncePass++;
    }
  }

  private begin(
    encoder: GPUCommandEncoder,
    outputs: (string | GPUTextureView)[],
    options: { clear?: GPUColor; keep?: boolean; resolve?: string; depth?: string } = {},
  ): GPURenderPassEncoder {
    const { clear, keep, resolve, depth } = options;
    return encoder.beginRenderPass({
      colorAttachments: outputs.map((output) => ({
        view: typeof output === 'string' ? (this.resources[output] as GPUTextureView) : output,
        resolveTarget: resolve ? (this.resources[resolve] as GPUTextureView) : undefined,
        clearValue: clear ?? [0, 0, 0, 0],
        loadOp: keep ? 'load' : 'clear',
        storeOp: resolve ? 'discard' : 'store',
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
  }

  private use(pass: GPURenderPassEncoder, draw: Draw, resources: Resources): void {
    pass.setPipeline(draw.pipeline);
    this.gpu.bind(pass, draw, resources);
  }

  private meshes(pass: GPURenderPassEncoder, films: FilmDraw[], edges = false): void {
    for (const film of films) {
      pass.setVertexBuffer(0, film.vertices);
      pass.setIndexBuffer(edges ? film.edges : film.triangles, 'uint32');
      pass.drawIndexed(edges ? film.edgeCount : film.triangleCount);
    }
  }

  /** Draw a full picture. */
  private paint(encoder: GPUCommandEncoder, draw: Draw, resources: Resources, outputs: (string | GPUTextureView)[]) {
    const pass = this.begin(encoder, outputs);
    this.use(pass, draw, resources);
    pass.draw(3);
    pass.end();
  }

  /** All bubbles and drops as seen by one of the two eyes. */
  private paintFilms(encoder: GPUCommandEncoder, films: FilmDraw[], resources: Resources, target: string): void {
    const { draws, late, world } = this;
    const pass = this.begin(encoder, ['filmSamples'], { resolve: target });
    this.use(pass, draws.film, resources);
    this.meshes(pass, films);
    // Until their own shader is there, small bubbles are only a little less smooth.
    this.use(pass, late.foam?.foam ?? draws.film, resources);
    this.meshes(pass, [this.foam]);
    if (world.spray.count > 0 && late.drops) {
      this.use(pass, late.drops.drops, resources);
      pass.setVertexBuffer(0, this.drops);
      pass.draw(4, world.spray.count);
    }
    pass.end();
  }

  /** The picture with light and reflections. */
  private paintBeauty(encoder: GPUCommandEncoder, large: FilmDraw[], output: GPUTextureView): void {
    const { gpu, draws, late } = this;
    const resources = { ...this.resources, scene: this.eyes[0] };

    const rings = this.begin(encoder, ['rippleMap']);
    if (late.drops && this.world.spray.impactCount) {
      this.use(rings, late.drops.ripples, resources);
      rings.setVertexBuffer(0, this.impacts);
      rings.draw(4, this.world.spray.impactCount);
    }
    rings.end();

    const shade = this.begin(encoder, ['sunMask'], { clear: [1, 1, 1, 1] });
    this.use(shade, draws.shade, resources);
    this.meshes(shade, [...large, this.foam]);
    shade.end();

    encoder.clearBuffer(this.resources.photonSums as GPUBuffer);
    const light = encoder.beginComputePass();
    gpu.run(light, draws.photons, resources, PHOTON_GRID);
    light.end();

    const mirrored = { ...resources, scene: this.eyes[1], steelDistance: this.nowhere };
    this.paintFilms(encoder, large, mirrored, 'mirrorTexture');
    this.paint(encoder, draws.look, resources, ['basinTexture', 'steelDistance']);
    this.paintFilms(encoder, large, resources, 'filmTexture');
    this.paint(encoder, draws.join, resources, ['sharpTexture']);
    this.paint(encoder, draws.glow, resources, ['glowTexture']);
    this.paint(encoder, draws.finish, resources, [output]);
  }

  /** One of the views without light, to the right of the divider. */
  private paintPlain(
    encoder: GPUCommandEncoder,
    draws: Ready<'views'>,
    large: FilmDraw[],
    output: GPUTextureView,
  ): void {
    const { floor, world } = this;
    const resources = { ...this.resources, scene: this.eyes[0] };
    const films = [...large, this.foam];
    const view = VIEWS[this.mode];
    const pass = this.begin(encoder, ['plainSamples'], {
      clear: PLAIN[this.mode].sky,
      resolve: 'plainTexture',
      depth: 'plainDepth',
    });
    if (view !== 'Mesh') {
      this.use(pass, draws.plainFilm, resources);
      this.meshes(pass, films);
    }
    this.use(pass, draws.plainWater, resources);
    pass.setVertexBuffer(0, floor.waterVertices);
    pass.setIndexBuffer(floor.waterIndices, 'uint32');
    pass.drawIndexed(floor.waterCount);
    if (world.spray.count > 0) {
      this.use(pass, draws.plainDrops, resources);
      pass.setVertexBuffer(0, this.drops);
      pass.draw(4, world.spray.count);
    }
    if (view !== 'Thickness') {
      this.use(pass, draws.plainGrid, resources);
      pass.setVertexBuffer(0, floor.gridVertices);
      pass.draw(floor.gridCount);
      this.use(pass, view === 'Clay' ? draws.clayEdges : draws.meshEdges, resources);
      this.meshes(pass, films, true);
    }
    pass.end();

    const compare = this.begin(encoder, [output], { keep: true });
    this.use(compare, draws.compare, resources);
    compare.draw(3);
    compare.end();
  }

  draw(camera: Camera): void {
    const { gpu } = this;
    this.resize();
    if (this.isSettling) {
      this.bounceLight(camera);
    }
    this.uploadShot(camera);
    this.uploadEyes(camera);
    const large = this.uploadWorld();
    for (const mesh of large) {
      // FilmDraw stores the index count used by drawIndexed.
      this.triangleCount += mesh.triangleCount / 3;
    }
    const encoder = gpu.device.createCommandEncoder();
    const output = this.context.getCurrentTexture().createView();
    const mesh = encoder.beginComputePass();
    gpu.run(mesh, this.draws.mesh, this.resources, [this.foamMesh.vertexCount]);
    mesh.end();
    this.paintBeauty(encoder, large, output);
    if (this.mode > 0 && this.split < 1 && this.late.views) {
      this.paintPlain(encoder, this.late.views, large, output);
    }
    gpu.device.queue.submit([encoder.finish()]);
  }
}
