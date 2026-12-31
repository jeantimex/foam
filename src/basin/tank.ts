/*
 * The simulation behind the basin demo: water from a tap runs down a chute and fills a basin.
 *
 * It shares the grid solver of the sea (shaders/solver): particles add their momentum to a grid, the grid finds the
 * pressure that keeps water from being squeezed, and hands the result back, with APIC as in the sea or with FLIP (see
 * transfer.wgsl). Two things differ from the sea: thin water has to run off smooth steel and lie on a floor, and the
 * only source of water is the tap. Where the water tumbles it traps air (plunge.wgsl), which
 * then becomes the same foam as in the sea (shaders/whitewater).
 */

import { linear, type Gpu, type Kernel, type Resources } from '../core/gpu';
import { smoothstep, toLinear } from '../core/math';
import type { Vec3 } from '../render/camera';
import { DEFAULTS, motionBlock, type Settings } from '../settings';

/** Scene coordinates of the lower corner of the grid. The same as in sink.wgsl. */
export const TANK_ORIGIN: Vec3 = [-3.04, -1.08, -0.24];
/** Extra space for splashes and puddles. Keep Medium within 512 padded voxels across. */
export const TANK_SIZE: Vec3 = [4.2, 2.16, 2.04];

/** What a level of detail costs and gives. */
export interface TankQuality {
  /** Edge of a grid cell in metres. */
  dx: number;
  /** Time step in seconds. */
  dt: number;
  /** Sweeps of the pressure solver per step. */
  sweeps: number;
  /** Pairs of extra smoothing passes over the drawn surface. */
  smoothing: number;
  /** How fine foam is: particles in a sea full of it, as in sim.ts. */
  whitewater: number;
}

export const TANK_QUALITY = {
  lite: { dx: 0.022, dt: 1 / 120, sweeps: 20, smoothing: 1, whitewater: 0.4e6 },
  low: { dx: 0.019, dt: 1 / 120, sweeps: 25, smoothing: 1, whitewater: 0.48e6 },
  medium: { dx: 0.0165, dt: 1 / 120, sweeps: 30, smoothing: 2, whitewater: 0.55e6 },
  high: { dx: 0.0125, dt: 1 / 240, sweeps: 36, smoothing: 4, whitewater: 0.55e6 },
  ultra: { dx: 0.0115, dt: 1 / 240, sweeps: 42, smoothing: 4, whitewater: 0.65e6 },
} satisfies Record<string, TankQuality>;
/** How particles take their velocity from the grid, see transfer.wgsl. */
export type TransferMethod = 'pic' | 'apic' | 'flip';
export type TankQualityName = keyof typeof TANK_QUALITY;

function gridSizeFor(dx: number): Vec3 {
  return TANK_SIZE.map((length) => Math.ceil(length / dx - 1e-3)) as Vec3;
}

function surfaceSizeFor(grid: Vec3): Vec3 {
  // Align texture copy rows to 256 bytes at two bytes per voxel.
  return [Math.ceil(grid[0] / 64) * 128, grid[1] * 2, grid[2] * 2];
}

/** The surface density buffer is the largest storage binding at every preset. */
export function supportsDetail(name: TankQualityName, limits: GPUSupportedLimits): boolean {
  const surface = surfaceSizeFor(gridSizeFor(TANK_QUALITY[name].dx));
  return count(surface) * 4 <= Math.min(limits.maxBufferSize, limits.maxStorageBufferBindingSize);
}

/** Opening of the tap: its middle in the scene, its radius in metres, and the speed of the water in m/s. */
const TAP_CENTER: Vec3 = [-2.085, -0.024, 1.6];
export const FAUCET_OUTLET: Vec3 = [0.09, 0.1, 0.49];
const TAP_RADIUS = 0.066;
const TAP_SPEED = 1.7;
/** A tap is turned on by hand: it starts with this share of the speed and takes some seconds to open fully. */
const TAP_START = 0.18;
const TAP_OPENING = [0.5, 2.6] as const;
/** Litres per second that pass the opening at 1 m/s. */
const TAP_LITRES = Math.PI * TAP_RADIUS ** 2 * 1000;
/** Litres after which the tap closes. The basin then stands a hand's breadth below its rim. */
export const FULL_LITRES = 178;
/** Litres there is room for. */
const ROOM_LITRES = 240;

/** Particles in a full cell, as everywhere in the solver. */
const PER_CELL = 8;
/** Steps between two sorts of the particles. */
const SORT_EVERY = 6;
const OVER_RELAXATION = 1.8;
/**
 * Seconds in which the pressure solver evens out a crowded cell (MIN_DRIFT_DT in matrix.wgsl). It does so by moving the
 * water. Much faster, at 240 steps per second, and the water would never come to rest.
 */
const DRIFT_TIME = 1 / 30;

/** Side of the maps in still.wgsl. */
const STILL_SIDE = 192;

/** Metres per cell of the flat map of foam, as in the sea. */
const FOAM_MAP_CELL = 0.006;

export const FOAM_SETTINGS: Settings = {
  ...DEFAULTS,
  foam: { ...DEFAULTS.foam, lifetime: 5 },
};

/**
 * Slots for foam and bubbles. Far fewer than `whitewater` of a quality, which tells how much foam one particle stands for:
 * a tap makes less foam than a sea.
 */
export const FOAM_SLOTS = 2 ** 18;
// One disjoint pair of candidates per hashed water cell.
const AIR_CELLS = 65536;
/** Seconds between two steps of the foam. It is slow, so it does not need the short steps of the water on High. */
const FOAM_STEP = 1 / 120;

/** Times that bubbles in foam make way for each other in one step of the foam. */
const PACKING_RUNS = 2;

/** Life of a bubble at the surface of clean water, compared with one in foam. */
const CLEAN_LIFE = 0.04;

const PARTICLE_ROW = 65536;
// Bytes per element, and places in the parameter block: see sim.ts and common.wgsl.
const PARAMS_BYTES = 784;
const PARTICLE_BYTES = 16;
const MOTION_BYTES = 48;
const WHITEWATER_BYTES = 32;
const MATRIX_ROW_BYTES = 8 + 36;
const PARAM_MAX_WHITEWATER = 7;
const PARAM_STEP_INDEX = 11;
const PARAM_FOAM_MAP = 12;
const PARAM_CELL = 14;
const PARAM_TIME_STEP = 16;
const PARAM_TIME = 19;
const PARAM_SWELL = 20;
const PARAM_POINTER = 24;
const PARAM_SETTINGS = 160;
const PARAM_OUTLET = 180;
const PARAM_POOL_LEVEL = 187;
const PARAM_JET_ORIGIN = 188;
const PARAM_RAFT = 192;

const count = (size: readonly number[]) => size.reduce((product, n) => product * n, 1);

export class Tank {
  readonly jet = { speed: 1.65, radius: 0.038, aeration: 0.8, size: 1.35, burst: 1, circulation: 1, drift: 1 };
  readonly stream = {
    /** Simulated seconds per second. */
    pace: 1,
    /** Cross-section of the stream and the water it brings, 1 as usual. */
    flow: 1,
    fill: 1,
  };
  readonly look = { light: 1, dispersion: 0 };
  readonly water = {
    particleSize: 0.45,
    waterColor: [1, 1, 1],
    transparency: 1,
    reflections: 1,
    solver: 'apic' as TransferMethod,
    apic: 1,
    flipDamping: 18,
    wallDrag: 2.5,
    filmDrag: 10,
    pressureSteps: 30,
  };

  readonly foam = {
    /** Whether bubbles hold together at the surface. In clean water they burst as soon as they get there. */
    holds: true,
    coverage: 1,
    color: [1, 1, 1],
    filmColor: [1, 1, 1],
    filmBrightness: 1,
    shadow: 0.2,
    stirRadiusCm: 6,
    surfaceLife: 1,
    bubbleLife: 1,
    bubbleRise: 1,
    spread: 1,
    airRate: 1,
    /** Size of new caps, 1 as usual. */
    birthSize: 1,
    impactThreshold: 1,
    tumbleRate: 1,
    seedDensity: 0.35,
    birthRate: 1,
    mergeRate: 1,
    largeGrowth: 3.5,
    wallSpacing: 0.65,
    opacity: 1,
    upperLight: 1,
    lowerLight: 0.24,
    detail: 1,
    arcWidth: 1,
    backing: 1,
    capHeight: 0.28,
    stirFoam: 1,
  };

  updateSettings(): void {
    if (this.isTap) {
      const { radius, aeration, size, burst } = this.jet;
      this.paramFloats.set([...FAUCET_OUTLET, radius, aeration, size, burst], PARAM_OUTLET);
      this.paramFloats.set(
        [...FAUCET_OUTLET.map((p, i) => p - TANK_ORIGIN[i]!), this.jet.circulation],
        PARAM_JET_ORIGIN,
      );
    }
    const water = this.water;
    const apic = water.solver === 'apic' ? water.apic : 0;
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
    const { holds, surfaceLife, bubbleLife, bubbleRise, spread } = this.foam;
    this.paramFloats.set(
      motionBlock({
        ...FOAM_SETTINGS,
        motion: { ...FOAM_SETTINGS.motion, apic },
        foam: {
          ...FOAM_SETTINGS.foam,
          lifetime: FOAM_SETTINGS.foam.lifetime * surfaceLife * (holds ? 1 : CLEAN_LIFE),
          spread,
        },
        bubbles: { ...FOAM_SETTINGS.bubbles, lifetime: bubbleLife, rise: bubbleRise },
      }),
      PARAM_SETTINGS,
    );
    const { birthRate, mergeRate, largeGrowth, wallSpacing, opacity, upperLight, lowerLight, detail } = this.foam;
    this.gpu.device.queue.writeBuffer(
      this.resources.controls as GPUBuffer,
      0,
      new Float32Array([
        holds ? birthRate : 0,
        mergeRate,
        largeGrowth,
        wallSpacing * 0.001,
        opacity,
        upperLight,
        lowerLight,
        detail,
        this.foam.arcWidth,
        this.foam.backing,
        this.foam.capHeight,
        this.foam.stirFoam,
        ...this.foam.color.map(toLinear),
        this.foam.shadow,
        ...this.foam.filmColor.map(toLinear),
        this.foam.filmBrightness,
        this.foam.airRate,
        this.foam.impactThreshold,
        this.foam.tumbleRate,
        this.foam.seedDensity,
        this.foam.birthSize,
        this.look.light,
      ]),
    );
  }

  readonly gridSize: Vec3;
  /** Voxels of the drawn water surface, twice as fine as the grid. The first number is padded for texture copies. */
  readonly surfaceSize: Vec3;
  readonly maxParticles: number;
  /** How fine foam is, see TankQuality. */
  readonly maxWhitewater: number;
  /** Cells of the coarse grid of bubbles under water, and of the flat map of foam. */
  private readonly volumeSize: Vec3;
  private readonly foamMapSize: [number, number];
  /** All buffers by the name they have in the shaders. */
  readonly resources: Resources = {};

  /** Simulated seconds since the tap was opened. */
  time = 0;
  steps = 0;
  /** Whether the tap runs. It closes by itself when the basin is full. */
  tapOpen = true;
  /** Litres that have come out of the tap. */
  delivered = 0;
  /** A tap that was opened by hand stays open, even if the basin runs over. */
  private byHand = false;
  /** What the pointer does to the water: where it is in the scene, how fast it moves, and how strongly it pulls. */
  stir = { position: [0, 0, 0] as Vec3, velocity: [0, 0, 0] as Vec3, strength: 0 };

  private tapParticles = 0;
  /** Seconds since the tap was last turned on. */
  private openFor = 0;
  private readonly binCount: number;
  private readonly surfaceTexture: GPUTexture;
  /** The same parameters with the time step of the foam. */
  private foamParams!: GPUBuffer;
  private readonly paramBytes = new ArrayBuffer(PARAMS_BYTES);
  private readonly paramFloats = new Float32Array(this.paramBytes);
  private readonly paramInts = new Uint32Array(this.paramBytes);
  private readonly sweeps: GPUBuffer[];

  private constructor(
    private readonly gpu: Gpu,
    private readonly kernels: Record<string, Kernel>,
    readonly quality: TankQuality,
    method: TransferMethod,
    readonly isTap: boolean,
  ) {
    if (isTap) {
      this.water.waterColor = [0.72, 0.7, 0.67];
      Object.assign(this.foam, {
        airRate: 1.25,
        surfaceLife: 0.1,
        bubbleLife: 0.25,
        bubbleRise: 2.5,
        spread: 0.6,
        seedDensity: 0.05,
        birthRate: 3,
        mergeRate: 2,
        largeGrowth: 6,
        wallSpacing: 0.25,
        capHeight: 0.38,
        backing: 0.26,
        filmBrightness: 0.62,
        shadow: 0.07,
      });
    }
    this.water.solver = method;
    this.water.pressureSteps = quality.sweeps;
    const { dx, dt } = quality;
    this.gridSize = gridSizeFor(dx);
    this.surfaceSize = surfaceSizeFor(this.gridSize);
    this.maxParticles = Math.ceil(((ROOM_LITRES / 1000 / dx ** 3) * PER_CELL) / PARTICLE_ROW) * PARTICLE_ROW;
    this.maxWhitewater = Math.ceil(quality.whitewater / PARTICLE_ROW) * PARTICLE_ROW;
    this.volumeSize = this.gridSize.map((n) => Math.ceil(n / 2)) as Vec3;
    this.foamMapSize = [0, 1].map((axis) => Math.ceil(TANK_SIZE[axis]! / FOAM_MAP_CELL)) as [number, number];
    this.binCount = count(this.gridSize.map((n) => Math.ceil(n / 4))) + 1;

    this.paramInts.set([...this.gridSize, this.maxParticles, ...this.surfaceSize]);
    this.paramInts.set([this.maxWhitewater, ...this.volumeSize], PARAM_MAX_WHITEWATER);
    this.paramInts.set(this.foamMapSize, PARAM_FOAM_MAP);
    this.paramFloats.set([FOAM_MAP_CELL, dx, dt, 1 / dx, dx / 2], PARAM_CELL);
    this.paramFloats.set([0, 0, 1, 1], PARAM_SWELL);

    this.createBuffers();
    this.surfaceTexture = this.createVolume('surface', this.surfaceSize, 'r16float');
    this.resources.surfaceTexture = this.surfaceTexture.createView();
    if (gpu.directSurface) {
      this.resources.surfaceOutput = this.resources.surfaceTexture;
    }
    const blocks = this.surfaceSize.map((n) => Math.ceil(n / 8)) as Vec3;
    this.resources.volumeTexture = this.createVolume('volume', this.volumeSize, 'rgba16float').createView();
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
    const cells = count(this.gridSize);
    const tiles = count(this.tileGridSize);
    const voxels = count(this.surfaceSize);
    const blocks = count(this.surfaceSize.map((n) => Math.ceil(n / 8)));
    const mapCells = count(this.foamMapSize);
    const volumeCells = count(this.volumeSize);
    const binGroups = Math.ceil(this.binCount / 256);
    resources.params = gpu.uniform('params', PARAMS_BYTES);
    resources.controls = gpu.uniform('controls', 112);
    resources.waterControls = gpu.uniform('waterControls', 32);
    this.updateSettings();
    this.foamParams = gpu.uniform('foamParams', PARAMS_BYTES);
    resources.tap = gpu.uniform('tap', 32);

    // What each of them holds is explained in sim.ts.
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
      stillness: 8 + STILL_SIDE ** 2 * 2 * 4,
      whitewater: FOAM_SLOTS * WHITEWATER_BYTES,
      whitewaterHead: 16,
      airPairs: AIR_CELLS * 8,
      airVolume: FOAM_SLOTS * 4,
      whitewaterCounts: (mapCells + volumeCells) * 4,
      foamLayers: mapCells * 4,
      foamLayersBlurred: mapCells * 4,
      foamPotential: mapCells * 8,
      bubbleSpots: mapCells * 9 * 16,
      pits: FOAM_SLOTS * 16,
      partners: FOAM_SLOTS * 4,
      pitSpots: mapCells * 9 * 4,
      wetness: volumeCells * 4,
      foamList: FOAM_SLOTS * 4,
      domeList: FOAM_SLOTS * 4,
      dropList: 32, // thrown foam is drawn as water already
      calmSea: 16, // only for the sea
      blocksNow: blocks * 4,
      blocksBefore: blocks * 4,
      blockList: blocks * 4,
      ...(gpu.directSurface ? {} : { packedSurface: voxels * 2 }),
    };
    for (const [name, bytes] of Object.entries(sizes)) {
      resources[name] = gpu.buffer(name, bytes);
    }
    for (const [name, bytes] of Object.entries({ sweepArgs: 32, tileArgs: 16, blockArgs: 16, drawArgs: 64 })) {
      resources[name] = gpu.buffer(name, bytes, GPUBufferUsage.INDIRECT);
    }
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

  /** Compile the shaders, create the buffers and put the steel into the grid. */
  static async create(gpu: Gpu, quality: TankQuality, method: TransferMethod = 'apic', isTap = false): Promise<Tank> {
    const compile = (shaders: string[], entry?: string, constants?: Record<string, number>) =>
      gpu.compute(['common', 'records', 'grid', ...shaders], entry, constants);
    const smoothing = ['block', gpu.directSurface ? 'surfstore' : 'surfpack', 'surfblur'];
    // Foam as in the close-up scene of the sea.
    const foam = { COVE_FOAM: 1 };
    // What bubbles do in every scene, and the numbers of this one.
    const rules = ['bubbles', 'basinrules'];
    const pending = {
      sinkGrid: compile(['sink', 'sinkgrid']),
      openFaces: compile(['solidface'], 'faces'),
      emptyTank: compile(['tap'], 'empty_tank'),
      openTap: compile(['tap']),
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
      transfer: compile(['sink', 'solid', 'watercontrols', 'transfer']),
      trapAir: compile([...rules, 'gather', 'foamcontrols', 'plunge']),
      pairAir: compile([...rules, 'foamcontrols', 'coalesce'], 'pair_air'),
      mergeAir: compile([...rules, 'foamcontrols', 'coalesce'], 'merge_air'),
      ...(isTap
        ? Object.fromEntries(
            [1, 2, 3].flatMap((round) => [
              [`pairAir${round}`, compile([...rules, 'foamcontrols', 'coalesce'], 'pair_air', { ROUND: round })],
              [`mergeAir${round}`, compile([...rules, 'foamcontrols', 'coalesce'], 'merge_air', { ROUND: round })],
            ]),
          )
        : {}),
      countWhitewater: compile(['domesize', 'scatter'], 'main'),
      foamLayers: compile(['raft']),
      foamBlur: compile(['threads', 'cohere'], 'across', foam),
      foamPotential: compile(['threads', 'cohere'], 'main', foam),
      moveWhitewater: compile([...rules, 'solid', 'gather', 'domesize', 'diffuse'], 'main', {
        ...foam,
        PACKED_FOAM: 1,
        FOAM_HOLD: 0.15,
        BOX_X: TANK_SIZE[0],
        BOX_Y: TANK_SIZE[1],
        BOX_Z: TANK_SIZE[2],
      }),
      claimSpots: compile(['pitsize', 'claim']),
      packBubbles: compile([...rules, 'pitsize', 'foamcontrols', 'packing']),
      mergeBubbles: compile([...rules, 'pitsize', 'foamcontrols', 'packing'], 'merge'),
      volume: compile(['volume'], 'main', { START_DRY: 1 }),
      listWhitewater: compile(['waves', 'compact'], 'white'),
      splat: compile(['splat']),
      listBlocks: compile(['blocks']),
      glaze: compile(['block', 'solid', 'sink', 'glaze']),
      smoothSurface: compile(smoothing, 'blur'),
      stillMeasure: compile(['sink', 'still'], 'measure'),
      stillBlurX: compile(['sink', 'still'], 'blur_x'),
      stillBlurY: compile(['sink', 'still'], 'blur_y'),
      stillFlatten: compile(['sink', 'still'], 'flatten'),
      storeSurface: compile(smoothing, 'blur_and_store'),
      occupancy: compile(['occupancy']),
    };
    const names = Object.keys(pending);
    const kernels = await Promise.all(Object.values(pending));
    const tank = new Tank(
      gpu,
      Object.fromEntries(kernels.map((kernel, i) => [names[i]!, kernel])),
      quality,
      method,
      isTap,
    );

    tank.upload();
    const encoder = gpu.device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    const solid = { ...tank.resources, solidIn: tank.resources.solidDistance! };
    gpu.run(pass, tank.kernels.sinkGrid!, solid, tank.gridSize);
    gpu.run(pass, tank.kernels.openFaces!, solid, tank.gridSize);
    pass.end();
    gpu.device.queue.submit([encoder.finish()]);
    tank.reset();
    return tank;
  }

  /** The chute starts dry. The faucet starts over a pool. */
  reset(): void {
    const replay = this.steps > 0;
    this.time = 0;
    this.steps = 0;
    this.tapOpen = true;
    this.byHand = false;
    this.delivered = 0;
    this.tapParticles = 0;
    this.openFor = 0;
    const { queue } = this.gpu.device;
    const encoder = this.gpu.device.createCommandEncoder();
    for (const name of [
      'pressure',
      'whitewater',
      'whitewaterHead',
      'whitewaterCounts',
      'airVolume',
      'airPairs',
      'wetness',
    ]) {
      encoder.clearBuffer(this.resources[name] as GPUBuffer);
    }

    // High has more than 65535 tiles. Clear stale cells directly on replay
    // instead of dispatching the entire tank as one list of active tiles.
    if (replay) {
      for (const name of [
        'gridSums',
        'cellCounts',
        'fillLevels',
        'activeCells',
        'gridVelocity',
        'velocityBefore',
        'tilesBefore',
      ]) {
        encoder.clearBuffer(this.resources[name] as GPUBuffer);
      }
    }
    queue.writeBuffer(this.resources.tileArgs as GPUBuffer, 0, new Uint32Array([0, 1, 1, 0]));

    const pass = encoder.beginComputePass();
    this.gpu.run(pass, this.kernels.emptyTank!, this.resources, linear(this.maxParticles));
    pass.end();
    queue.submit([encoder.finish()]);
  }

  toggleTap(): void {
    this.tapOpen = !this.tapOpen;
    this.byHand = this.tapOpen;
  }

  private upload(): void {
    const { position, velocity, strength } = this.stir;
    if (this.isTap) {
      // Match empty_tank's lattice. A manually reopened tap can overflow the rim.
      const spacing = this.quality.dx / 2;
      const initialVolume = (Math.floor(1.05 / spacing) * spacing) ** 2 * Math.floor(0.098 / spacing) * spacing;
      const depth = (initialVolume + this.delivered / 1000) / (2 * 0.5307) ** 2;
      this.paramFloats[PARAM_POOL_LEVEL] = Math.min(0.18 - TANK_ORIGIN[2], 0.1443 + depth);
      // Walls near the jet turn its outflow towards the open side of the basin. The raft sways a little around that.
      const sway = 0.18 * Math.sin(0.7 * this.time) + 0.08 * Math.sin(1.9 * this.time);
      const angle = Math.atan2(-FAUCET_OUTLET[1], -0.0237 - FAUCET_OUTLET[0]) + sway;
      this.paramFloats.set([Math.cos(angle), Math.sin(angle), this.jet.drift], PARAM_RAFT);
    }
    this.paramInts[PARAM_STEP_INDEX] = this.steps;
    this.paramFloats[PARAM_TIME] = this.time;
    this.paramFloats.set(
      [...position.map((p, i) => p - TANK_ORIGIN[i]!), this.foam.stirRadiusCm / 100, ...velocity, strength],
      PARAM_POINTER,
    );
    this.gpu.device.queue.writeBuffer(this.resources.params as GPUBuffer, 0, this.paramBytes);

    // The foam counts its own steps, because it takes turns between them.
    this.paramInts[PARAM_STEP_INDEX] = Math.floor(this.steps / this.foamEvery);
    this.paramFloats[PARAM_TIME_STEP] = FOAM_STEP;
    this.gpu.device.queue.writeBuffer(this.foamParams, 0, this.paramBytes);
    this.paramFloats[PARAM_TIME_STEP] = this.quality.dt;
  }

  /** Let in as much water as belongs into this step. Returns the number of particles. */
  private pour(): number {
    const { dx, dt } = this.quality;
    this.openFor = this.tapOpen ? this.openFor + dt : 0;
    const speed = this.isTap
      ? this.jet.speed
      : TAP_SPEED * (TAP_START + (1 - TAP_START) * smoothstep(...TAP_OPENING, this.openFor));
    const radius = this.isTap ? this.jet.radius : TAP_RADIUS * Math.sqrt(this.stream.flow);
    const center = this.isTap ? FAUCET_OUTLET : TAP_CENTER;
    const litres = this.tapOpen
      ? (this.isTap ? Math.PI * radius ** 2 * 1000 : TAP_LITRES * this.stream.flow) * speed * dt
      : 0;
    this.delivered += litres;
    // Fractions of a particle are carried over, so that not a drop gets lost.
    const total = Math.floor((this.delivered / 1000 / dx ** 3) * PER_CELL);
    const added = total - this.tapParticles;
    const data = new DataView(new ArrayBuffer(32));
    [...center.map((p, i) => p - TANK_ORIGIN[i]!), radius, speed].forEach((value, i) => {
      data.setFloat32(i * 4, value, true);
    });
    data.setUint32(20, added, true);
    data.setUint32(24, this.tapParticles, true);
    this.gpu.device.queue.writeBuffer(this.resources.tap as GPUBuffer, 0, data.buffer);
    this.tapParticles = total;
    return added;
  }

  /** Reorder particles in memory by position, see Sim.sort(). */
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

  /** Steps of the water per step of the foam. */
  private get foamEvery(): number {
    return Math.round(FOAM_STEP / this.quality.dt);
  }

  /** Let the water trap air, and move foam and bubbles. */
  private moveFoam(pass: GPUComputePassEncoder): void {
    const resources = { ...this.resources, params: this.foamParams };
    const run = (name: string, items: readonly number[]) => {
      this.gpu.run(pass, this.kernels[name]!, resources, items);
    };
    const allFoam = linear(FOAM_SLOTS);
    run('trapAir', linear(this.maxParticles));
    run('pairAir', allFoam);
    run('mergeAir', linear(AIR_CELLS));
    for (let round = 1; this.isTap && round < 4; round++) {
      run(`pairAir${round}`, allFoam);
      run(`mergeAir${round}`, linear(AIR_CELLS));
    }
    run('countWhitewater', allFoam);
    run('foamLayers', this.foamMapSize);
    run('foamBlur', this.foamMapSize);
    run('foamPotential', this.foamMapSize);
    run('moveWhitewater', allFoam);
  }

  /** Advance the water by one time step. */
  step(): void {
    const { gpu, kernels, resources } = this;
    const allParticles = linear(this.maxParticles);
    if (!this.byHand && this.delivered >= (this.isTap ? 104 : FULL_LITRES) * this.stream.fill) {
      this.tapOpen = false;
    }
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
      run('openTap', [added]);
    }
    pass.end();
    encoder.clearBuffer(resources.tilesNow as GPUBuffer);
    if (this.steps % this.foamEvery === 0) {
      encoder.clearBuffer(resources.whitewaterCounts as GPUBuffer);
      encoder.clearBuffer(resources.airPairs as GPUBuffer);
      encoder.clearBuffer(resources.bubbleSpots as GPUBuffer);
    }
    encoder.clearBuffer(resources.tileArgs as GPUBuffer, 0, 4);
    encoder.clearBuffer(resources.matrix as GPUBuffer, 0, 16);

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
    if (this.steps % this.foamEvery === 0) {
      this.moveFoam(pass);
      for (let i = 0; i < PACKING_RUNS; i++) {
        pass.end();
        encoder.clearBuffer(resources.pitSpots as GPUBuffer);
        pass = encoder.beginComputePass();
        const foam = { ...resources, params: this.foamParams };
        gpu.run(pass, kernels.claimSpots!, foam, linear(FOAM_SLOTS));
        gpu.run(pass, kernels.packBubbles!, foam, linear(FOAM_SLOTS));
        gpu.run(pass, kernels.mergeBubbles!, foam, linear(FOAM_SLOTS));
      }
    }
    pass.end();
    gpu.device.queue.submit([encoder.finish()]);
    this.steps++;
    this.time += this.quality.dt;
  }

  /** Build the surface to draw from the particles. */
  surface(encoder: GPUCommandEncoder): void {
    const { gpu, kernels, resources, surfaceSize } = this;
    const allBlocks = surfaceSize.map((n) => Math.ceil(n / 8));
    encoder.clearBuffer(resources.blocksNow as GPUBuffer);
    encoder.clearBuffer(resources.stillness as GPUBuffer, 0, 8);
    gpu.device.queue.writeBuffer(resources.blockArgs as GPUBuffer, 0, new Uint32Array([0, 2, 1, 0]));

    // Draw calls: droplets, foam, a plain count, clear bubbles. compact.wgsl counts them.
    const drawArgs = new Uint32Array([4, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0, 4, 0, 0, 0]);
    gpu.device.queue.writeBuffer(resources.drawArgs as GPUBuffer, 0, drawArgs);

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
    // Calm water is flat, see still.wgsl.
    for (const name of ['stillMeasure', 'stillBlurX', 'stillBlurY', 'stillFlatten']) {
      gpu.run(pass, kernels[name]!, resources, [STILL_SIDE + 8, STILL_SIDE + 8]);
    }
    runOnListedBlocks('smoothSurface', 'surfaceDensity', 'surfaceScratch');
    runOnListedBlocks('storeSurface', 'surfaceScratch', 'surfaceDensity');
    const occupancy = {
      ...resources,
      densityIn: resources.surfaceDensity!,
      outputTexture: resources.occupancyTexture!,
    };
    gpu.run(pass, kernels.occupancy!, occupancy, allBlocks);
    gpu.run(pass, kernels.volume!, { ...resources, outputTexture: resources.volumeTexture! }, this.volumeSize);
    gpu.run(pass, kernels.listWhitewater!, resources, linear(FOAM_SLOTS));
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
