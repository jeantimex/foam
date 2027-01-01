/*
 * The glass demo: water is poured into a glass. It waits for Play. This file starts it, runs the frame loop and connects the controls:
 * drag to circle the glass, scroll to come closer, drag with the right button to stir. T turns the stream, R starts again, and
 * the space bar pauses.
 */

import { Gpu } from '../core/gpu';
import { clamp } from '../core/math';
import { sampler, showCounts } from '../basin/census';
import { SCENE_PAGES, scenePanel, type Missing } from '../basin/panel';
import { Camera, type Vec3 } from '../render/camera';
import { connectSplit } from '../ui/split';
import { MODES } from '../ui/views';
import pictures from './views.webp';
import { GLASS_FOV, GlassPicture } from './picture';
import { Pour, POUR_QUALITY, type PourQualityName } from './pour';

/** Show how many particles of water and how many tiny bubbles there are. */
function particleCounter({ device }: Gpu, { resources, maxParticles }: Pour): () => void {
  const [slots, fizz] = [resources.freeSlots as GPUBuffer, resources.fizz as GPUBuffer];
  const copy = (encoder: GPUCommandEncoder, readback: GPUBuffer) => {
    encoder.copyBufferToBuffer(slots, 0, readback, 0, 4);
    encoder.copyBufferToBuffer(fizz, 0, readback, 4, fizz.size);
  };
  return sampler(device, 4 + fizz.size, copy, (data) => {
    // Eight numbers per bubble. The fourth is its radius, 0 in a free slot.
    const bubbles = new Float32Array(data, 4);
    let foam = 0;
    for (let i = 3; i < bubbles.length; i += 8) {
      foam += bubbles[i]! > 0 ? 1 : 0;
    }
    showCounts({ water: maxParticles - new Uint32Array(data, 0, 1)[0]!, foam });
  });
}

/** Steps that may be made up for in one frame. A slower computer shows slower motion instead. */
const MAX_STEPS = 6;
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = element<HTMLCanvasElement>('view');
const play = element<HTMLButtonElement>('play');
const divider = element('split');
const query = new URLSearchParams(location.search);
const isPhone = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
/** The views that make sense here. */
const VIEWS = MODES.slice(0, 3);
/** Size of the picture relative to the screen, in percent. Only the visitor changes it, never the load of the GPU. */
const resolutions = [50, 75, 100];

class App {
  ready = false;
  readonly camera = new Camera(
    { yaw: 0, pitch: 0.297, distance: 8, target: [-0.088, 0, 0.6] },
    { yaw: [-Infinity, Infinity], pitch: [0.03, 1.35], distance: [1.6, 14] },
  );
  resolution = resolutions.find((n) => String(n) === query.get('resolution')) ?? (isPhone ? 50 : 100);
  private paused = false;
  private redraw = true;
  private pending = 0;
  private lastTime = 0;
  private inFlight = 0;
  private readonly countParticles: () => void;

  constructor(
    readonly gpu: Gpu,
    readonly pour: Pour,
    readonly picture: GlassPicture,
  ) {
    this.camera.fov = GLASS_FOV;
    this.countParticles = particleCounter(gpu, pour);
    picture.samples = isPhone ? 1 : 2;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    const action = paused ? 'Play' : 'Pause';
    play.classList.toggle('paused', paused);
    play.setAttribute('aria-label', action);
    play.title = `${action} (Space)`;
  }

  togglePause(): void {
    this.setPaused(!this.paused);
  }

  setView(index: number): void {
    this.picture.mode = index;
    divider.hidden = index === 0;
    element('split-name').textContent = VIEWS[index]!;
    this.redraw = true;
  }

  requestDraw(): void {
    this.redraw = true;
  }

  restart(): void {
    this.pour.reset();
    this.pending = 0;
    this.setPaused(false);
  }

  /** Simulate a number of seconds at once and draw the result. */
  advance(seconds: number): void {
    for (let i = Math.round(seconds / this.pour.quality.dt); i > 0; i--) {
      this.pour.step();
    }
    this.draw(true);
  }

  draw(waterMoved: boolean): void {
    const density = (this.resolution / 100) * Math.min(devicePixelRatio, 2);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map((n) => Math.max(1, Math.round(n * density)));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width!;
      canvas.height = height!;
    }
    this.picture.draw(this.camera, waterMoved);
    if (waterMoved) {
      this.countParticles();
    }
  }

  frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    if (this.inFlight >= 2) {
      return;
    }
    const interval = now - this.lastTime;
    this.lastTime = now;
    const { dt } = this.pour.quality;
    let steps = 0;
    if (!this.paused) {
      this.pending += Math.min(interval / 1000, 0.1) * this.pour.stream.pace;
      steps = Math.min(Math.floor(this.pending / dt), MAX_STEPS);
      this.pending = Math.min(this.pending - steps * dt, dt);
    }
    for (let i = 0; i < steps; i++) {
      this.pour.step();
    }
    this.pour.stir.strength *= Math.exp(-interval / 65);
    const cameraMoved = this.camera.update(interval / 1000);
    if (steps === 0 && !cameraMoved && !this.redraw) {
      return;
    }
    this.redraw = false;
    this.draw(steps > 0);
    this.inFlight++;
    void this.gpu.device.queue.onSubmittedWorkDone().then(() => this.inFlight--);
  };
}

function connectPointer(app: App): void {
  const pointers = new Map<number, { x: number; y: number }>();
  const gap = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) : 1;
  };
  let lastTime = 0;
  canvas.addEventListener('pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    lastTime = event.timeStamp;
  });
  canvas.addEventListener('pointermove', (event) => {
    const last = pointers.get(event.pointerId);
    if (!last) {
      return;
    }
    const before = gap();
    const here = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, here);
    if (pointers.size === 2) {
      app.camera.zoom(before / gap());
    } else if (event.buttons & 2) {
      const dt = Math.max((event.timeStamp - lastTime) / 1000, 1 / 240);
      stir(last, here, dt);
    } else {
      app.camera.orbit(here.x - last.x, here.y - last.y);
    }
    lastTime = event.timeStamp;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(type, (event) => pointers.delete(event.pointerId));
  }
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const units = event.deltaMode === 1 ? 16 : 1;
      app.camera.zoom(Math.exp(clamp(event.deltaY * units * (event.ctrlKey ? 0.01 : 0.0015), -1, 1)));
    },
    { passive: false },
  );

  /** Move the water in the upright plane through the middle of the glass that faces the camera. */
  function stir(from: { x: number; y: number }, to: { x: number; y: number }, dt: number) {
    const { camera } = app;
    const { clientWidth: w, clientHeight: h } = canvas;
    const scale = (2 * GlassPicture.tanHalfHeight(w / h)) / h;
    const at = (p: { x: number; y: number }) => {
      const [x, y] = [(p.x - w / 2) * scale, (h / 2 - p.y) * scale];
      const ray = camera.forward.map((f, i) => f + camera.right[i]! * x + camera.up[i]! * y) as Vec3;
      const [fx, fy] = camera.forward;
      const depth = -(camera.eye[0] * fx + camera.eye[1] * fy) / (ray[0] * fx + ray[1] * fy);
      return camera.eye.map((e, i) => e + ray[i]! * depth) as Vec3;
    };
    const [last, here] = [at(from), at(to)];
    app.pour.stir = {
      position: here,
      velocity: here.map((p, i) => clamp((p - last[i]!) / dt, -2, 2)) as Vec3,
      strength: 0.5,
    };
  }
}

/** Why some settings do nothing here. */
const NO_FILM = 'Only in Basin, which draws fine foam as a film. Here each bubble is drawn.';
const NO_CROWD = 'Only in Basin, where clear bubbles grow out of a film.';
const MISSING: Missing = {
  filmColor: NO_FILM,
  filmBrightness: NO_FILM,
  opacity: NO_FILM,
  shadow: NO_FILM,
  backing: NO_FILM,
  detail: NO_FILM,
  capHeight: 'Only in Basin, where large bubbles stand above the surface as caps.',
  arcWidth: 'Only in Basin, where large bubbles stand above the surface as caps.',
  lowerLight: 'Only in Basin, where large bubbles stand above the surface as caps.',
  bubbleLife: 'Only in Basin. Here bubbles do not age under water.',
  seedDensity: NO_CROWD,
  birthRate: NO_CROWD,
  wallSpacing: NO_CROWD,
};

function remember(key: string, value: string): URL {
  const url = new URL(location.href);
  url.searchParams.set(key, value);
  history.replaceState(null, '', url);
  return url;
}

async function start(): Promise<void> {
  const fail = (error: unknown) => {
    document.body.classList.add('loading', 'failed');
    element('message').textContent = error instanceof Error ? error.message : String(error);
  };
  try {
    const gpu = await Gpu.create();
    gpu.onCompiled = () => {
      const { requested, done } = gpu.compileProgress;
      element('bar').style.width = `${(done / requested) * 100}%`;
    };
    void gpu.device.lost.then(({ message }) => fail(new Error(`The graphics device was lost. ${message}`)));
    const names = Object.keys(POUR_QUALITY) as PourQualityName[];
    const usual = isPhone ? 'lite' : 'high';
    const detail = names.find((name) => name === query.get('detail')) ?? usual;
    const solver = query.get('solver');
    const pour = Pour.create(gpu, POUR_QUALITY[detail], solver === 'flip' || solver === 'pic' ? solver : 'apic');
    const picture = await GlassPicture.create(gpu, pour, canvas);
    const app = new App(gpu, await pour, picture);
    Object.assign(window, { app }); // for the console and for tests

    connectPointer(app);
    const selectView = scenePanel(
      { name: 'glass', settings: app.pour, missing: MISSING, views: VIEWS },
      () => {
        app.pour.updateSettings();
        app.requestDraw();
      },
      (index) => app.setView(index),
      {
        details: names,
        detail,
        supported: names,
        resolutions,
        resolution: app.resolution,
        setResolution: (percent) => {
          app.resolution = percent;
          remember('resolution', String(percent));
          app.requestDraw();
        },
        setSolver: (method) => remember('solver', method),
        setDetail: (name) => {
          remember('view', VIEWS[app.picture.mode]!.toLowerCase());
          location.replace(remember('detail', name));
        },
        setScene: (name) => location.assign(SCENE_PAGES[name]!),
      },
    );
    document.documentElement.style.setProperty('--pictures', `url(${pictures})`);
    connectSplit(divider, picture, () => app.requestDraw());
    const wanted = query.get('view')?.toLowerCase();
    selectView(
      Math.max(
        0,
        VIEWS.findIndex((name) => name.toLowerCase() === wanted),
      ),
    );
    addEventListener('resize', () => app.requestDraw());
    play.addEventListener('click', () => app.togglePause());
    element('replay').addEventListener('click', () => app.restart());
    addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLInputElement || event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }
      if (/^[1-3]$/.test(event.key)) {
        selectView(Number(event.key) - 1);
      } else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        app.togglePause();
      } else if (event.key.toLowerCase() === 'r') {
        app.restart();
      } else if (event.key.toLowerCase() === 't') {
        app.pour.toggle();
      }
    });
    app.setPaused(true);
    app.draw(true);
    app.ready = true;
    document.body.classList.remove('loading');
    requestAnimationFrame(app.frame);
  } catch (error) {
    fail(error);
  }
}

void start();
