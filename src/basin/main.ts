/*
 * The basin demo: water from a tap runs down a chute and fills a basin. This file starts it, runs the frame loop and
 * connects mouse and keyboard: T turns the tap, R starts again, and the space bar pauses.
 *
 * It waits for Play before following the water. Pressing the scene hands the camera to the visitor.
 */

import { Gpu } from '../core/gpu';
import { clamp } from '../core/math';
import { Camera, type Limits, type Vec3 } from '../render/camera';
import { MODES } from '../ui/views';
import { connectSplit } from '../ui/split';
import { particleCounter } from './census';
import { filmView, type View } from './film';
import { connectPointer } from './navigation';
import { basinPanel } from './panel';
import { FIELD_OF_VIEW, Picture } from './picture';
import { Tank, TANK_QUALITY, type TankQualityName } from './tank';

const LIMITS: Limits = { yaw: [-Infinity, Infinity], pitch: [0.06, 1.5], distance: [0.18, 9] };
/** Steps that may be made up for in one frame. A slower computer shows slow motion instead. */
const MAX_STEPS = 8;
/**
 * How well a picture is drawn, from best to fastest: its size relative to the screen, rays per pixel, and the distance
 * between photons in metres. A smaller picture is blurred, so that comes last, and only phones go below 0.7.
 */
const EFFORTS = [
  { scale: 1, samples: 2, photonSpacing: 0.004 },
  { scale: 1, samples: 1, photonSpacing: 0.004 },
  { scale: 1, samples: 1, photonSpacing: 0.007 },
  { scale: 0.85, samples: 1, photonSpacing: 0.007 },
  { scale: 0.7, samples: 1, photonSpacing: 0.007 },
  ...[0.55, 0.42].map((scale) => ({ scale, samples: 1, photonSpacing: 0.007 })),
];
/** Pixels from which one ray for each is enough to start with. */
const LARGE_PICTURE = 3.5e6;
/** Time between pictures in milliseconds above which the next faster effort is taken. */
const SLOW_FRAME = 24;
/** The same where that makes the picture smaller. A sharp picture is worth more than the last few pictures per second. */
const TOO_SLOW_FRAME = 36;
/** Time between pictures below which the next better effort is tried. */
const QUICK_FRAME = 17.5;
/** How often a better effort is tried. Otherwise a computer on the edge would change back and forth for ever. */
const MOST_TRIES = 4;

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = element<HTMLCanvasElement>('view');
const play = element<HTMLButtonElement>('play');
const divider = element('split');
const query = new URLSearchParams(location.search);
const isPhone = /Android|iPhone|iPad|Mobile/.test(navigator.userAgent);

/** The level of detail from the address (?detail=), or a suitable one. */
function chooseQuality(): TankQualityName {
  const asked = query.get('detail');
  return asked && asked in TANK_QUALITY ? (asked as TankQualityName) : isPhone ? 'lite' : 'high';
}

class App {
  ready = false;
  private paused = false;
  private redraw = false;
  private view: View = filmView(0);
  /** The visitor's camera. Until there is one, the film runs. */
  camera?: Camera;
  private effort = 0;
  private tries = 0;
  private pending = 0;
  private lastTime = 0;
  private frameTime = 12;
  private framesAtEffort = 0;
  private inFlight = 0;
  private readonly countParticles: () => void;

  constructor(
    readonly gpu: Gpu,
    readonly tank: Tank,
    readonly picture: Picture,
  ) {
    this.countParticles = particleCounter(gpu.device, tank);
    const density = Math.min(devicePixelRatio, 2);
    this.setEffort(canvas.clientWidth * canvas.clientHeight * density ** 2 > LARGE_PICTURE ? 1 : 0);
  }

  private setEffort(effort: number): void {
    this.effort = effort;
    this.framesAtEffort = 0;
    this.frameTime = SLOW_FRAME * 0.9;
    this.picture.samples = EFFORTS[effort]!.samples;
    this.picture.photonSpacing = EFFORTS[effort]!.photonSpacing;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    const action = paused ? 'Play' : 'Pause';
    play.classList.toggle('paused', paused);
    play.setAttribute('aria-label', action);
    play.title = action + ' (Space)';
  }

  togglePause(): void {
    this.setPaused(!this.paused);
  }

  setView(index: number): void {
    this.picture.mode = index;
    divider.hidden = index === 0;
    element('split-name').textContent = MODES[index]!;
    this.redraw = true;
  }

  requestDraw(): void {
    this.redraw = true;
  }

  updateSettings(): void {
    this.tank.updateSettings();
    this.redraw = true;
  }

  /** Simulate a number of seconds at once and draw the result. */
  advance(seconds: number): void {
    for (let i = Math.round(seconds / this.tank.quality.dt); i > 0; i--) {
      this.tank.step();
    }
    this.draw(true);
  }

  restart(): void {
    this.tank.reset();
    this.tank.stir.strength = 0;
    this.camera = undefined;
    this.pending = 0;
    this.setPaused(false);
  }

  /** Hand the camera over at the place where it is now. */
  takeCamera(): Camera {
    if (!this.camera) {
      const { eye, forward } = this.view;
      // Circle around the point where the view meets the height of the basin.
      const distance = clamp((eye[2] - 0.05) / -forward[2], 1, 5);
      const target = eye.map((p, i) => p + forward[i]! * distance) as Vec3;
      const pitch = Math.asin(-forward[2]);
      this.camera = new Camera({ yaw: Math.atan2(-forward[0], forward[1]), pitch, distance, target }, LIMITS);
      this.camera.fov = FIELD_OF_VIEW;
    }
    return this.camera;
  }

  private draw(waterMoved: boolean): void {
    const scale = EFFORTS[this.effort]!.scale * Math.min(devicePixelRatio, 2);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map((n) => Math.max(1, Math.round(n * scale)));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width!;
      canvas.height = height!;
    }
    this.view = this.camera ?? filmView(this.tank.time);
    this.picture.draw(this.view, waterMoved);
    if (waterMoved) {
      this.countParticles();
    }
  }

  /** Draw faster if frames keep arriving late, and better again if there is time. */
  private adapt(interval: number): void {
    if (interval > 200) {
      return; // the tab was in the background
    }
    this.frameTime += (interval - this.frameTime) * 0.05;
    this.framesAtEffort++;
    const fastest = isPhone ? EFFORTS.length - 1 : 4;
    const next = EFFORTS[Math.min(this.effort + 1, fastest)]!;
    const limit = next.scale < EFFORTS[this.effort]!.scale && !isPhone ? TOO_SLOW_FRAME : SLOW_FRAME;
    if (this.frameTime > limit && this.framesAtEffort > 90 && this.effort < fastest) {
      this.setEffort(this.effort + 1);
    } else if (
      this.frameTime < QUICK_FRAME &&
      this.framesAtEffort > 300 &&
      this.effort > 0 &&
      this.tries < MOST_TRIES
    ) {
      this.tries++;
      this.setEffort(this.effort - 1);
    }
  }

  frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    // Two pictures on their way are enough. More would only make the mouse lag.
    if (this.inFlight >= 2) {
      return;
    }
    const interval = now - this.lastTime;
    this.lastTime = now;
    this.adapt(interval);

    const { dt } = this.tank.quality;
    let steps = 0;
    if (!this.paused) {
      this.pending += Math.min(interval / 1000, 0.1);
      steps = Math.min(Math.floor(this.pending / dt), MAX_STEPS);
      this.pending = Math.min(this.pending - steps * dt, dt);
    }
    for (let i = 0; i < steps; i++) {
      this.tank.step();
    }
    this.tank.stir.strength *= Math.exp(-interval / 65);
    const cameraMoved = this.camera?.update(interval / 1000) ?? false;
    if (steps === 0 && !cameraMoved && !this.picture.isSettling && this.paused && !this.redraw) {
      return;
    }
    this.redraw = false;
    this.draw(steps > 0);
    this.inFlight++;
    void this.gpu.device.queue.onSubmittedWorkDone().then(() => this.inFlight--);
  };
}

async function start(): Promise<void> {
  const message = element('message');
  try {
    const gpu = await Gpu.create();
    gpu.onCompiled = () => {
      const { requested, done } = gpu.compileProgress;
      element('bar').style.width = `${(done / requested) * 100}%`;
    };
    void gpu.device.lost.then(({ message: reason }) => fail(new Error(`The graphics device was lost. ${reason}`)));
    const solver = query.get('solver');
    const tank = Tank.create(
      gpu,
      TANK_QUALITY[chooseQuality()],
      solver === 'flip' || solver === 'pic' ? solver : 'apic',
    );
    const picture = await Picture.create(gpu, tank, canvas);
    const app = new App(gpu, await tank, picture);
    Object.assign(window, { app }); // for the console and for tests

    connectPointer(canvas, app);
    connectSplit(divider, picture, () => app.requestDraw());
    const selectView = basinPanel(
      app.tank,
      () => app.updateSettings(),
      (index) => app.setView(index),
    );
    const requested = query.get('view')?.toLowerCase();
    selectView(
      Math.max(
        0,
        MODES.findIndex((name) => name.toLowerCase() === requested),
      ),
    );
    play.addEventListener('click', () => app.togglePause());
    element('replay').addEventListener('click', () => app.restart());
    addEventListener('keydown', (event) => {
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLSelectElement ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        (event.target instanceof HTMLButtonElement && event.key === ' ')
      ) {
        return;
      }
      if (/^[1-5]$/.test(event.key)) {
        selectView(Number(event.key) - 1);
        return;
      }
      const actions: Record<string, () => void> = {
        ' ': () => app.togglePause(),
        r: () => app.restart(),
        t: () => app.tank.toggleTap(),
      };
      actions[event.key.toLowerCase()]?.();
    });

    // Let the light on the steel settle before anybody sees it.
    while (picture.isSettling) {
      app.advance(0);
      await gpu.device.queue.onSubmittedWorkDone();
    }
    app.setPaused(true);
    app.ready = true;
    document.body.classList.remove('loading');
    requestAnimationFrame(app.frame);
  } catch (error) {
    fail(error);
  }

  function fail(error: unknown): void {
    document.body.classList.add('loading', 'failed');
    message.textContent = error instanceof Error ? error.message : String(error);
  }
}

void start();
