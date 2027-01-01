/*
 * The simulation behind the glass: a stream from the upper left fills a glass, and drags in tiny bubbles.
 *
 * The water is solved by the same kernels as in the basin (shaders/solver, and transfer.wgsl from shaders/basin). Only the
 * shape of the vessel, the source and the bubbles are new. The scene is ten times as large as in life, see shape.ts.
 */

import { linear, type Gpu, type Kernel, type Resources } from '../core/gpu';
import type { TransferMethod } from '../basin/tank';
import { clamp, smoothstep, toLinear } from '../core/math';
import type { Vec3 } from '../render/camera';
import { DEFAULTS, motionBlock } from '../settings';
import { litresUpTo, shapeTable } from './shape';

/** Scene coordinates of the lower corner of the grid, as in glassplace.wgsl, and the size of the box in metres. */
export const GLASS_ORIGIN: Vec3 = [-0.62, -0.46, -0.04];
export const GLASS_BOX: Vec3 = [1.1, 0.92, 1.9];

interface PourQuality {
  /** Edge of a grid cell in metres. */
  dx: number;
  /** Time step in seconds. */
  dt: number;
  /** Sweeps of the pressure solver per step. */
  sweeps: number;
  /** Pairs of extra smoothing passes over the drawn surface. */
  smoothing: number;
  /** Slots for tiny bubbles. */
  bubbles: number;
}

export const POUR_QUALITY = {
  lite: { dx: 0.0185, dt: 1 / 120, sweeps: 24, smoothing: 1, bubbles: 6144 },
  low: { dx: 0.0165, dt: 1 / 240, sweeps: 25, smoothing: 2, bubbles: 8192 },
  medium: { dx: 0.0145, dt: 1 / 240, sweeps: 26, smoothing: 4, bubbles: 10240 },
  high: { dx: 0.0115, dt: 1 / 240, sweeps: 32, smoothing: 7, bubbles: 16384 },
  ultra: { dx: 0.0095, dt: 1 / 240, sweeps: 40, smoothing: 8, bubbles: 20480 },
} satisfies Record<string, PourQuality>;
export type PourQualityName = keyof typeof POUR_QUALITY;

/** The stream: where it enters the scene, and its velocity there. It falls in a curve and meets the water a little right of the middle. */
const OUTLET: Vec3 = [-0.26, 0, 1.72];
const DIRECTION: Vec3 = [1.1, 0, -3];
/** Width of the stream over its depth: it comes from the lip of a jug. */
const FLATNESS = 1.75;
/** Litres in the glass when the stream stops by itself, as a height of the water at rest. */
const FULL_HEIGHT = 0.94;
/** Most litres there is room for: a full glass and what runs over. */
const ROOM_LITRES = 250;

const PER_CELL = 8;
const SORT_EVERY = 6;
const OVER_RELAXATION = 1.8;
const DRIFT_TIME = 1 / 30;
const STILL_SIDE = 192;
/** Cells of the grid of bubbles and entries of each, as in fizzgrid.wgsl. */
const FIZZ_CELLS = 56 * 46 * 64;
/** Room in their lists for each bubble. Most touch one or two cells. */
const FIZZ_ENTRIES = 8;
/** Buckets in which bubbles look for a partner to merge with. */
const FIZZ_BUCKETS = 16384;

// Bytes per element, and places in the parameter block: see common.wgsl.
const PARTICLE_ROW = 65536;
const PARAMS_BYTES = 784;
const PARTICLE_BYTES = 16;
const MOTION_BYTES = 48;
const FIZZ_BYTES = 32;
const MATRIX_ROW_BYTES = 8 + 36;
const PARAM_VOLUME = 8;
const PARAM_STEP_INDEX = 11;
const PARAM_CELL = 15;
const PARAM_TIME = 19;
const PARAM_SWELL = 20;
const PARAM_POINTER = 24;
const PARAM_SETTINGS = 160;

const count = (size: readonly number[]) => size.reduce((product, n) => product * n, 1);

export class Pour {
  /** The same settings as in the basin (basin/tank.ts), with the values of this scene. Those of foam films are missing. */
  readonly stream = { pace: 1, flow: 1, fill: 1 };
  readonly water = {
    particleSize: 0.45,
    waterColor: [1, 1, 1],
    transparency: 1,
    reflections: 1,
    solver: 'apic' as TransferMethod,
    apic: 1,
    flipDamping: 18,
    // Glass is smoother than steel.
    wallDrag: 0.3,
    filmDrag: 1,
    pressureSteps: 32,
  };
  readonly look = { light: 1, dispersion: 1 };
  readonly foam = {
    /** Whether bubbles hold together at the surface. In clean water they burst there. */
    holds: false,
    coverage: 1,
    color: [1, 1, 1],
    upperLight: 1,
    airRate: 1,
    birthSize: 1,
    impactThreshold: 1,
    tumbleRate: 1,
    stirRadiusCm: 7,
    // Clean water: stirring alone makes no bubbles.
    stirFoam: 0,
    surfaceLife: 1,
    bubbleRise: 1,
    spread: 1,
    mergeRate: 1,
    largeGrowth: 1,
  };

  /** Hand changed settings to the solver. The others are read in every step or picture. */
  updateSettings(): void {
    const { water } = this;
    const apic = water.solver === 'apic' ? water.apic : 0;
    this.paramFloats.set(motionBlock({ ...DEFAULTS, motion: { ...DEFAULTS.motion, apic } }), PARAM_SETTINGS);
    this.gpu.device.queue.writeBuffer(
      this.resources.waterControls as GPUBuffer,
      0,
      new Float32Array([
        ...water.waterColor.map(toLinear),
        water.transparency,
        water.reflections,
        water.solver === 'flip' ? water.flipDamping : -1,
        water.wallDrag,
        water.filmDrag,
      ]),
    );
  }

  readonly gridSize: Vec3;
  readonly surfaceSize: Vec3;
  readonly maxParticles: number;
  readonly resources: Resources = {};

  time = 0;
  steps = 0;
  /** Whether the stream runs. */
  pouring = true;
  /** Litres that have come out so far. */
  delivered = 0;
  stir = { position: [0, 0, 0] as Vec3, velocity: [0, 0, 0] as Vec3, strength: 0 };
  /** A stream that was opened by hand runs until it is closed, or the glass runs over. */
  private byHand = false;
  /** Seconds since the stream stopped. */
  private quietFor = 0;
  private emitted = 0;
  private readonly binCount: number;
  private readonly surfaceTexture: GPUTexture;
  private readonly paramBytes = new ArrayBuffer(PARAMS_BYTES);
  private readonly paramFloats = new Float32Array(this.paramBytes);
  private readonly paramInts = new Uint32Array(this.paramBytes);
  private readonly sweeps: GPUBuffer[];

  private constructor(
    private readonly gpu: Gpu,
    private readonly kernels: Record<string, Kernel>,
    readonly quality: PourQuality,
    method: TransferMethod,
  ) {
    const { dx, dt } = quality;
    this.gridSize = GLASS_BOX.map((length) => Math.ceil(length / dx - 1e-3)) as Vec3;
    const [x, y, z] = this.gridSize;
    // Rows of texture copies are aligned to 256 bytes at two bytes per voxel.
    this.surfaceSize = [Math.ceil(x / 64) * 128, y * 2, z * 2];
    this.maxParticles = Math.ceil(((ROOM_LITRES / 1000 / dx ** 3) * PER_CELL) / PARTICLE_ROW) * PARTICLE_ROW;
    this.binCount = count(this.gridSize.map((n) => Math.ceil(n / 4))) + 1;

    this.paramInts.set([...this.gridSize, this.maxParticles, ...this.surfaceSize]);
    this.paramInts.set(
      this.gridSize.map((n) => Math.ceil(n / 2)),
      PARAM_VOLUME,
    );
    this.paramFloats.set([dx, dt, 1 / dx, dx / 2], PARAM_CELL);
    this.paramFloats.set([0, 0, 1, 1], PARAM_SWELL);
    this.water.pressureSteps = quality.sweeps;
    this.water.solver = method;

    this.createBuffers();
    this.updateSettings();
    this.surfaceTexture = this.createVolume('surface', this.surfaceSize, 'r16float');
    this.resources.surfaceTexture = this.surfaceTexture.createView();
    if (gpu.directSurface) {
      this.resources.surfaceOutput = this.resources.surfaceTexture;
    }
    const blocks = this.surfaceSize.map((n) => Math.ceil(n / 8)) as Vec3;
    this.resources.occupancyTexture = this.createVolume('occupancy', blocks, 'rgba16float').createView();

    // The two halves of a pressure sweep: the relaxation factor, and which colour of the chessboard is updated.
    this.sweeps = [0, 1].map((color) => {
      const buffer = gpu.uniform('sweep', 16);
      const data = new DataView(new ArrayBuffer(16));
      data.setFloat32(0, OVER_RELAXATION, true);
      data.setUint32(4, color, true);
      gpu.device.queue.writeBuffer(buffer, 0, data.buffer);
      return buffer;
    });
  }

  private createBuffers(): void {
    const { gpu, resources } = this;
    const { queue } = gpu.device;
    const cells = count(this.gridSize);
    const tiles = count(this.tileGridSize);
    const voxels = count(this.surfaceSize);
    const blocks = count(this.surfaceSize.map((n) => Math.ceil(n / 8)));
    const binGroups = Math.ceil(this.binCount / 256);
    resources.params = gpu.uniform('params', PARAMS_BYTES);
    resources.jet = gpu.uniform('jet', 48);
    resources.fizzSettings = gpu.uniform('fizzSettings', 48);
    resources.waterControls = gpu.uniform('waterControls', 32);

    // What each of them holds is explained in the shaders that declare them.
    const sizes = {
      particles: this.maxParticles * PARTICLE_BYTES,
      motions: this.maxParticles * MOTION_BYTES,
      freeSlots: (this.maxParticles + 4) * 4,
      sortedParticles: this.maxParticles * PARTICLE_BYTES,
      sortedMotions: this.maxParticles * MOTION_BYTES,
      binCounts: Math.ceil(binGroups / 4) * 4096,
      binSums: Math.ceil(binGroups / 4) * 16,
      gridSums: cells * 24,
      cellCounts: cells * 4,
      fillLevels: cells * 4,
      solidDistance: cells * 4,
      openFractions: cells * 16,
      gridVelocity: cells * 16,
      velocityBefore: cells * 16,
      activeCells: cells * 4,
      pressure: cells * 4,
      matrix: 16 + Math.ceil(cells / 4) * 2 * MATRIX_ROW_BYTES,
      cellErrors: 16,
      tilesNow: tiles * 4,
      tilesBefore: tiles * 4,
      tileList: tiles * 4,
      densitySums: voxels * 4,
      surfaceDensity: voxels * 4,
      surfaceScratch: voxels * 4,
      stillness: 8 + STILL_SIDE ** 2 * 2 * 8,
      blocksNow: blocks * 4,
      blocksBefore: blocks * 4,
      blockList: blocks * 4,
      fizz: this.quality.bubbles * FIZZ_BYTES,
      fizzFirst: (FIZZ_CELLS + 1) * 4,
      fizzCells: this.quality.bubbles * FIZZ_ENTRIES * 8,
      fizzPairs: FIZZ_BUCKETS * 2 * 4,
      fizzRoom: this.quality.bubbles * 16,
      ...(gpu.directSurface ? {} : { packedSurface: voxels * 2 }),
    };
    for (const [name, bytes] of Object.entries(sizes)) {
      resources[name] = gpu.buffer(name, bytes);
    }
    for (const [name, bytes] of Object.entries({ sweepArgs: 32, tileArgs: 16, blockArgs: 16 })) {
      resources[name] = gpu.buffer(name, bytes, GPUBufferUsage.INDIRECT);
    }
    const shape = shapeTable();
    resources.glassShape = gpu.buffer('glassShape', shape.byteLength);
    queue.writeBuffer(resources.glassShape, 0, shape);
  }

  private createVolume(label: string, size: Vec3, format: GPUTextureFormat): GPUTexture {
    const writable = label !== 'surface' || this.gpu.directSurface;
    return this.gpu.device.createTexture({
      label,
      size,
      dimension: '3d',
      format,
      usage: GPUTextureUsage.TEXTURE_BINDING | (writable ? GPUTextureUsage.STORAGE_BINDING : GPUTextureUsage.COPY_DST),
    });
  }

  /** Tiles of 4 x 4 x 8 cells along each axis. */
  private get tileGridSize(): Vec3 {
    const [x, y, z] = this.gridSize;
    return [Math.ceil(x / 4), Math.ceil(y / 4), Math.ceil(z / 8)];
  }

  static async create(gpu: Gpu, quality: PourQuality, method: TransferMethod): Promise<Pour> {
    const compile = (shaders: string[], entry?: string, constants?: Record<string, number>) =>
      gpu.compute(['common', 'records', 'grid', ...shaders], entry, constants);
    const smoothing = ['block', gpu.directSurface ? 'surfstore' : 'surfpack', 'surfblur'];
    const calm = ['glassplace', 'glassshape', 'solid', 'calm'];
    // What bubbles do in every scene, and the numbers of this one.
    const rules = ['bubbles', 'glassrules'];
    const pending = {
      glassGrid: compile(['glassplace', 'glassshape', 'glassgrid']),
      openFaces: compile(['solidface'], 'faces'),
      emptyGlass: compile(['pourjet'], 'empty_glass'),
      pourJet: compile(['pourjet']),
      sortTally: compile(['sort'], 'tally'),
      sortGroupSums: compile(['sort'], 'block_sum'),
      sortScan: compile(['sort'], 'scan'),
      sortSpread: compile(['sort'], 'spread'),
      sortFreeCount: compile(['sort'], 'free_count'),
      sortPlace: compile(['sort'], 'place'),
      wipeTiles: compile(['tile', 'wipe']),
      particlesToGrid: compile(['p2g']),
      listTiles: compile(['tiles']),
      fillLevels: compile(['tile', 'fill']),
      gravity: compile(['tile', 'gravity']),
      pressureRows: compile(['tile', 'freesurface', 'matrixlists', 'matrix'], 'main', { MIN_DRIFT_DT: DRIFT_TIME }),
      sweepArgs: compile(['matrixlists', 'args']),
      pressureSweep: compile(['matrixlists', 'sor']),
      applyPressure: compile(['tile', 'freesurface', 'project']),
      transfer: compile(['glassplace', 'solid', 'watercontrols', 'transfer']),
      moveFizz: compile([...rules, 'gather', 'solid', 'fizzrecords', 'fizz']),
      packFizz: compile([...rules, 'fizzrecords', 'fizzgrid', 'fizzpack']),
      pairFizz: compile([...rules, 'fizzrecords', 'fizzmerge'], 'pair'),
      mergeFizz: compile([...rules, 'fizzrecords', 'fizzmerge'], 'merge'),
      fizzCells: compile(['fizzrecords', 'fizzgrid', 'fizzcells']),
      ribbon: compile(['ribbon']),
      splat: compile(['splat']),
      listBlocks: compile(['blocks']),
      glaze: compile(['block', 'solid', 'glassplace', 'glaze']),
      smoothSurface: compile(smoothing, 'blur'),
      calmMeasure: compile(calm, 'measure'),
      calmBlurX: compile(calm, 'blur_x'),
      calmBlurY: compile(calm, 'blur_y'),
      calmFlatten: compile(calm, 'flatten'),
      storeSurface: compile(smoothing, 'blur_and_store'),
      occupancy: compile(['occupancy']),
    };
    const names = Object.keys(pending);
    const kernels = await Promise.all(Object.values(pending));
    const pour = new Pour(gpu, Object.fromEntries(kernels.map((kernel, i) => [names[i]!, kernel])), quality, method);

    pour.upload();
    const encoder = gpu.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    const solid = { ...pour.resources, solidIn: pour.resources.solidDistance! };
    gpu.run(pass, pour.kernels.glassGrid!, solid, pour.gridSize);
    gpu.run(pass, pour.kernels.openFaces!, solid, pour.gridSize);
    pass.end();
    gpu.device.queue.submit([encoder.finish()]);
    pour.reset();
    return pour;
  }

  /** Empty the glass and begin to pour. */
  reset(): void {
    this.time = 0;
    this.steps = 0;
    this.pouring = true;
    this.byHand = false;
    this.delivered = 0;
    this.emitted = 0;
    this.quietFor = 0;
    const encoder = this.gpu.device.createCommandEncoder();
    for (const name of [
      'pressure',
      'gridSums',
      'cellCounts',
      'fillLevels',
      'activeCells',
      'gridVelocity',
      'velocityBefore',
      'tilesBefore',
      'fizz',
      'fizzPairs',
      'fizzRoom',
    ]) {
      encoder.clearBuffer(this.resources[name] as GPUBuffer);
    }
    this.gpu.device.queue.writeBuffer(this.resources.tileArgs as GPUBuffer, 0, new Uint32Array([0, 1, 1, 0]));
    const pass = encoder.beginComputePass();
    this.gpu.run(pass, this.kernels.emptyGlass!, this.resources, linear(this.maxParticles));
    pass.end();
    this.gpu.device.queue.submit([encoder.finish()]);
  }

  toggle(): void {
    this.pouring = !this.pouring;
    this.byHand = this.pouring;
  }

  private upload(): void {
    const { position, velocity, strength } = this.stir;
    this.paramInts[PARAM_STEP_INDEX] = this.steps;
    this.paramFloats[PARAM_TIME] = this.time;
    this.paramFloats.set(
      [...position.map((p, i) => p - GLASS_ORIGIN[i]!), this.foam.stirRadiusCm / 100, ...velocity, strength],
      PARAM_POINTER,
    );
    this.gpu.device.queue.writeBuffer(this.resources.params as GPUBuffer, 0, this.paramBytes);
  }

  /** Let in as much water as belongs into this step. Returns the number of particles. */
  private pour(): number {
    const { dx, dt } = this.quality;
    const limit = this.byHand ? ROOM_LITRES * 0.94 : litresUpTo(FULL_HEIGHT * this.stream.fill);
    if (this.delivered >= limit) {
      this.pouring = false;
    }
    this.quietFor = this.pouring ? 0 : this.quietFor + dt;

    // The stream swells within a moment, and its lower end is round. The jug is put down slowly, so the stream ends thin.
    const ending = clamp((limit - this.delivered) / 20, 0.2, 1);
    const radius = 0.055 * Math.sqrt(this.stream.flow * ending) * (0.45 + 0.55 * smoothstep(0, 0.09, this.time));
    const speed = Math.hypot(...DIRECTION);
    this.delivered += this.pouring ? Math.PI * radius ** 2 * speed * dt * 1000 : 0;
    const total = Math.floor((this.delivered / 1000 / dx ** 3) * PER_CELL);
    const added = total - this.emitted;

    const { queue } = this.gpu.device;
    const jet = new DataView(new ArrayBuffer(48));
    [...OUTLET.map((p, i) => p - GLASS_ORIGIN[i]!), radius, ...DIRECTION].forEach((value, i) => {
      jet.setFloat32(i * 4, value, true);
    });
    jet.setUint32(28, added, true);
    jet.setUint32(32, this.emitted, true);
    [FLATNESS, this.time, this.quietFor].forEach((value, i) => jet.setFloat32(36 + i * 4, value, true));
    queue.writeBuffer(this.resources.jet as GPUBuffer, 0, jet.buffer);
    this.emitted = total;

    const { foam } = this;
    const fizz = new DataView(new ArrayBuffer(48));
    fizz.setUint32(0, Math.max(total, 1), true);
    [
      0.009 * foam.airRate,
      foam.birthSize,
      foam.bubbleRise,
      foam.mergeRate,
      foam.impactThreshold,
      foam.tumbleRate,
      foam.stirFoam,
      foam.surfaceLife,
      foam.spread,
      foam.largeGrowth,
      foam.holds ? 1 : 0,
    ].forEach((value, i) => fizz.setFloat32(4 + i * 4, value, true));
    queue.writeBuffer(this.resources.fizzSettings as GPUBuffer, 0, fizz.buffer);
    return added;
  }

  /** Reorder particles in memory by position. */
  private sort(encoder: GPUCommandEncoder): void {
    const { gpu, kernels, resources } = this;
    const allParticles = linear(this.maxParticles);
    const allGroups = [Math.ceil(this.binCount / 1024) * 4];
    encoder.clearBuffer(resources.binCounts as GPUBuffer);
    const pass = encoder.beginComputePass();
    gpu.run(pass, kernels.sortTally!, resources, allParticles);
    gpu.run(pass, kernels.sortGroupSums!, resources, allGroups);
    gpu.run(pass, kernels.sortScan!, resources, [1]);
    gpu.run(pass, kernels.sortSpread!, resources, allGroups);
    gpu.run(pass, kernels.sortFreeCount!, resources, [1]);
    gpu.run(pass, kernels.sortPlace!, resources, allParticles);
    pass.end();
    [resources.particles, resources.sortedParticles] = [resources.sortedParticles!, resources.particles!];
    [resources.motions, resources.sortedMotions] = [resources.sortedMotions!, resources.motions!];
  }

  /** Advance the water by one time step. */
  step(): void {
    const { gpu, kernels, resources } = this;
    const allParticles = linear(this.maxParticles);
    this.upload();
    const added = this.pour();

    const encoder = gpu.device.createCommandEncoder();
    if (this.steps % SORT_EVERY === 0) {
      this.sort(encoder);
    }
    const run = (name: string, items: readonly number[]) => gpu.run(pass, kernels[name]!, resources, items);
    const runOnTiles = (name: string) => {
      gpu.runIndirect(pass, kernels[name]!, resources, resources.tileArgs as GPUBuffer);
    };

    let pass = encoder.beginComputePass();
    runOnTiles('wipeTiles');
    if (added > 0) {
      run('pourJet', [added]);
    }
    pass.end();
    encoder.clearBuffer(resources.tilesNow as GPUBuffer);
    encoder.clearBuffer(resources.tileArgs as GPUBuffer, 0, 4);
    encoder.clearBuffer(resources.matrix as GPUBuffer, 0, 16);
    if (this.foam.holds) {
      encoder.clearBuffer(resources.fizzFirst as GPUBuffer);
    }

    pass = encoder.beginComputePass();
    run('particlesToGrid', allParticles);
    run('listTiles', this.tileGridSize);
    runOnTiles('fillLevels');
    runOnTiles('gravity');
    runOnTiles('pressureRows');
    run('sweepArgs', [1]);
    for (let i = 0; i < this.water.pressureSteps; i++) {
      this.sweeps.forEach((sweep, color) => {
        const bindings = { ...resources, sweep };
        gpu.runIndirect(pass, kernels.pressureSweep!, bindings, resources.sweepArgs as GPUBuffer, color * 16);
      });
    }
    runOnTiles('applyPressure');
    run('transfer', allParticles);
    if (this.foam.holds) {
      run('fizzCells', linear(this.quality.bubbles));
      run('packFizz', linear(this.quality.bubbles));
    }
    run('moveFizz', linear(this.quality.bubbles));
    if (this.foam.mergeRate > 0) {
      run('pairFizz', linear(this.quality.bubbles));
      run('mergeFizz', linear(FIZZ_BUCKETS));
    }
    pass.end();
    gpu.device.queue.submit([encoder.finish()]);
    this.steps++;
    this.time += this.quality.dt;
  }

  /** Build the surface to draw from the particles, and the grid of bubbles. */
  surface(encoder: GPUCommandEncoder): void {
    const { gpu, kernels, resources, surfaceSize } = this;
    const allBlocks = surfaceSize.map((n) => Math.ceil(n / 8));
    encoder.clearBuffer(resources.blocksNow as GPUBuffer);
    encoder.clearBuffer(resources.fizzFirst as GPUBuffer);
    encoder.clearBuffer(resources.stillness as GPUBuffer, 0, 8);
    gpu.device.queue.writeBuffer(resources.blockArgs as GPUBuffer, 0, new Uint32Array([0, 2, 1, 0]));

    const pass = encoder.beginComputePass();
    const runOnListedBlocks = (name: string, densityIn: string, densityOut: string) => {
      const bindings = { ...resources, densityIn: resources[densityIn]!, densityOut: resources[densityOut]! };
      gpu.runIndirect(pass, kernels[name]!, bindings, resources.blockArgs as GPUBuffer);
    };
    gpu.run(pass, kernels.splat!, resources, linear(this.maxParticles));
    gpu.run(pass, kernels.listBlocks!, resources, allBlocks);
    runOnListedBlocks('glaze', 'surfaceDensity', 'surfaceScratch');
    // Smooth it until single particles no longer show. Between them the two buffers take turns.
    for (let i = 0; i < this.quality.smoothing; i++) {
      runOnListedBlocks('smoothSurface', 'surfaceDensity', 'surfaceScratch');
      runOnListedBlocks('smoothSurface', 'surfaceScratch', 'surfaceDensity');
    }
    gpu.run(pass, kernels.ribbon!, resources, surfaceSize);
    // Not while the stream runs: seen from above, it would count as part of the surface.
    if (this.quietFor > 0.4) {
      for (const name of ['calmMeasure', 'calmBlurX', 'calmBlurY', 'calmFlatten']) {
        gpu.run(pass, kernels[name]!, resources, [STILL_SIDE, STILL_SIDE]);
      }
    }
    runOnListedBlocks('smoothSurface', 'surfaceDensity', 'surfaceScratch');
    runOnListedBlocks('storeSurface', 'surfaceScratch', 'surfaceDensity');
    const occupancy = {
      ...resources,
      densityIn: resources.surfaceDensity!,
      outputTexture: resources.occupancyTexture!,
    };
    gpu.run(pass, kernels.occupancy!, occupancy, allBlocks);
    gpu.run(pass, kernels.fizzCells!, resources, linear(this.quality.bubbles));
    pass.end();

    if (!gpu.directSurface) {
      encoder.copyBufferToTexture(
        {
          buffer: resources.packedSurface as GPUBuffer,
          bytesPerRow: surfaceSize[0] * 2,
          rowsPerImage: surfaceSize[1],
        },
        { texture: this.surfaceTexture },
        surfaceSize,
      );
    }
  }
}
