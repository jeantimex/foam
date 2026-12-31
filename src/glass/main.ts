/*
 * The glass demo: water is poured into a glass. It waits for Play. This file starts it, runs the frame loop and connects the controls:
 * drag to circle the glass, scroll to come closer, drag with the right button to stir. T turns the stream, R starts again, and
 * the space bar pauses.
 */

import GUI from 'lil-gui';
import { Gpu } from '../core/gpu';
import { clamp } from '../core/math';
import { sampler, showCounts } from '../basin/census';
import { choices } from '../basin/panel';
import { Camera, type Vec3 } from '../render/camera';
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
/** How well a picture is drawn, from best to fastest: its size relative to the screen, rays per pixel, and colours bent apart. */
const EFFORTS = [
  { scale: 1, samples: 2, dispersion: true },
  { scale: 1, samples: 1, dispersion: true },
  { scale: 0.85, samples: 1, dispersion: true },
  { scale: 0.8, samples: 1, dispersion: false },
  { scale: 0.6, samples: 1, dispersion: false },
];
const SLOW_FRAME = 24;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = element<HTMLCanvasElement>('view');
const play = element<HTMLButtonElement>('play');
const query = new URLSearchParams(location.search);

class App {
  ready = false;
  readonly camera = new Camera(
    { yaw: 0, pitch: 0.297, distance: 8, target: [-0.088, 0, 0.6] },
    { yaw: [-Infinity, Infinity], pitch: [0.03, 1.35], distance: [1.6, 14] },
  );
  effort = 0;
  /** Multiplies the simulated time per second. */
  readonly pace = { speed: 1 };
  private paused = false;
  private redraw = true;
  private pending = 0;
  private lastTime = 0;
  private frameTime = 14;
  private framesAtEffort = 0;
  private inFlight = 0;
  private readonly countParticles: () => void;

  constructor(
    readonly gpu: Gpu,
    readonly pour: Pour,
    readonly picture: GlassPicture,
  ) {
    this.camera.fov = GLASS_FOV;
    this.countParticles = particleCounter(gpu, pour);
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
    const { scale, samples, dispersion } = EFFORTS[this.effort]!;
    const density = scale * Math.min(devicePixelRatio, 2);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map((n) => Math.max(1, Math.round(n * density)));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width!;
      canvas.height = height!;
    }
    this.picture.samples = samples;
    const { look } = this.picture;
    const { dispersion: wanted } = look;
    look.dispersion = dispersion ? wanted : 0;
    this.picture.draw(this.camera, waterMoved);
    look.dispersion = wanted;
    if (waterMoved) {
      this.countParticles();
    }
  }

  /** Draw faster if frames keep arriving late. */
  private adapt(interval: number): void {
    if (interval > 200) {
      return; // the tab was in the background
    }
    this.frameTime += (interval - this.frameTime) * 0.05;
    if (++this.framesAtEffort > 90 && this.frameTime > SLOW_FRAME && this.effort < EFFORTS.length - 1) {
      this.effort++;
      this.framesAtEffort = 0;
      this.frameTime = 14;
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
      this.adapt(interval);
      this.pending += Math.min(interval / 1000, 0.1) * this.pace.speed;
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

function panel(app: App, detail: PourQualityName): void {
  const gui = new GUI({ title: 'WebGPU Foam', width: 300 });
  gui.domElement.id = 'panel';
  gui.$title.setAttribute('aria-label', 'WebGPU Foam settings');
  gui.$title.title = 'WebGPU Foam settings';
  gui.$title.innerHTML = `
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8"
      stroke-linecap="round" aria-hidden="true">
      <path d="M4 7h9m4 0h3M4 17h3m4 0h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" />
    </svg>
    <span>WebGPU Foam</span>`;
  choices(
    gui.$children,
    'Scene',
    ['basin', 'glass'],
    'glass',
    (name) => (name === 'basin' ? 'Basin' : 'Glass'),
    'Switching scenes restarts the simulation.',
    () => location.assign('./'),
  );
  choices(
    gui.$children,
    'Detail',
    Object.keys(POUR_QUALITY) as PourQualityName[],
    detail,
    (name) => name[0]!.toUpperCase() + name.slice(1),
    'Higher detail adds particles and uses more GPU memory. Changing detail reloads the demo.',
    (name) => {
      const url = new URL(location.href);
      url.searchParams.set('detail', name);
      location.replace(url);
    },
  );
  const { settings } = app.pour;
  const { look } = app.picture;
  const add = (target: object, key: string, range: [number, number, number], name: string, help: string) => {
    const controller = gui.add(target, key as never, ...range).name(name);
    const note = document.createElement('div');
    note.className = 'foam-help';
    note.id = `foam-help-${key}`;
    note.textContent = help;
    controller.domElement.after(note);
    controller.domElement.querySelector('input')?.setAttribute('aria-describedby', note.id);
  };
  add(app.pace, 'speed', [0.1, 1.5, 0.05], 'Speed', '1 shows a real glass about three times slower than life.');
  add(
    settings,
    'stream',
    [0.3, 1.6, 0.05],
    'Stream',
    'Cross-section of the stream. A thicker one fills the glass sooner.',
  );
  add(
    settings,
    'level',
    [0.4, 1.05, 0.01],
    'Fill height',
    'The stream stops when the water at rest will stand this high.',
  );
  add(settings, 'bubbles', [0, 2, 0.05], 'Tiny bubbles', 'How readily air is dragged under as fine bubbles.');
  add(settings, 'bubbleSize', [0.5, 2, 0.05], 'Bubble size', 'Applies to bubbles born from now on.');
  add(
    settings,
    'bubbleRise',
    [0.2, 3, 0.05],
    'Rise speed',
    'Lower values let the water carry bubbles around for longer.',
  );
  add(
    look,
    'dispersion',
    [0, 4, 0.1],
    'Dispersion',
    'How far glass and water bend colours apart. 1 is a little more than in life.',
  );
  add(look, 'light', [0.2, 2, 0.05], 'Light', 'Brightness of the room and the sun.');
  add(look, 'sparkle', [0, 2, 0.05], 'Bubble glints', 'Brightness of the points of light on the bubbles.');
  gui.onChange(() => app.requestDraw());
  gui.close();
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
    const usual = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 'lite' : 'high';
    const detail = names.find((name) => name === query.get('detail')) ?? usual;
    const pour = Pour.create(gpu, POUR_QUALITY[detail]);
    const picture = await GlassPicture.create(gpu, pour, canvas);
    const app = new App(gpu, await pour, picture);
    Object.assign(window, { app }); // for the console and for tests

    connectPointer(app);
    panel(app, detail);
    addEventListener('resize', () => app.requestDraw());
    play.addEventListener('click', () => app.togglePause());
    element('replay').addEventListener('click', () => app.restart());
    addEventListener('keydown', (event) => {
      if (event.target instanceof HTMLInputElement || event.ctrlKey || event.altKey || event.metaKey) {
        return;
      }
      if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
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
