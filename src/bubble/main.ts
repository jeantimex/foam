/*
 * The soap bubble demo: two bubbles drift together in the basin, share a wall and become one. It waits for Play. Drag a
 * bubble to pull it, click to poke it, and double-click to pop it. P pops one, R starts again, and the space bar pauses.
 */

import { SCENE_PAGES } from '../basin/panel';
import { Gpu } from '../core/gpu';
import { Camera } from '../render/camera';
import { changeDetail, isPhone, requestedDetail, showLiteNotice } from '../ui/quality';
import { connectSplit } from '../ui/split';
import { bubblePanel } from './panel';
import { BubblePicture, VIEWS } from './picture';
import { SCALE } from './place';
import { connectPointer } from './pointer';
import { World } from './sim/world';
import pictures from './views.webp';

/** Time for the simulation in every frame, in milliseconds. A slower computer shows slower motion instead. */
const BUDGET = 11;
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = element<HTMLCanvasElement>('view');
const play = element<HTMLButtonElement>('play');
const divider = element('split');
const triangles = element('triangles');
const formatCount = new Intl.NumberFormat('en-US');
const query = new URLSearchParams(location.search);
/** Size of the picture relative to the screen, in percent. Only the visitor changes it, never the load of the GPU. */
const resolutions = [50, 75, 100];

/** Optional phone diagnostics. Count callbacks skipped by the two-frame queue limit separately from slow physics. */
function playbackStats() {
  const line = document.createElement('p');
  line.id = 'playback-stats';
  element('census').append(line);
  let windowStart = 0;
  let simulated = 0;
  let frames = 0;
  let skipped = 0;
  let cpu = 0;
  return {
    reset() {
      windowStart = frames = skipped = cpu = 0;
      line.textContent = '';
    },
    skip() {
      skipped++;
    },
    frame(now: number, time: number, physicsMs: number) {
      if (windowStart) {
        frames++;
        cpu += physicsMs;
        const elapsed = (now - windowStart) / 1000;
        if (elapsed < 1) {
          return;
        }
        const speed = Math.round((100 * (time - simulated)) / elapsed);
        const blocked = Math.round((100 * skipped) / (frames + skipped));
        line.textContent = `${Math.round(frames / elapsed)} fps · ${speed}% speed · ${(cpu / frames).toFixed(1)} ms physics · ${blocked}% queue skips`;
      }
      windowStart = now;
      simulated = time;
      frames = skipped = cpu = 0;
    },
  };
}

class App {
  ready = false;
  readonly camera = new Camera(
    { yaw: 0.4, pitch: 0.31, distance: 1.45, target: [0.02, 0, 0.18] },
    { yaw: [-Infinity, Infinity], pitch: [0.3, 1.5], distance: [3 * SCALE, 20 * SCALE] },
  );
  resolution = resolutions.find((n) => String(n) === query.get('resolution')) ?? (isPhone ? 50 : 100);
  private paused = false;
  private redraw = true;
  private lastTime = 0;
  private inFlight = 0;
  private lastBubbles = -1;
  private lastTriangles = -1;
  private readonly stats = query.get('stats') === '1' ? playbackStats() : undefined;

  constructor(
    readonly gpu: Gpu,
    readonly world: World,
    readonly picture: BubblePicture,
  ) {}

  setPaused(paused: boolean): void {
    if (!paused && this.paused) {
      this.stats?.reset();
    }
    this.paused = paused;
    const action = paused ? 'Play' : 'Pause';
    play.classList.toggle('paused', paused);
    play.setAttribute('aria-label', action);
    play.title = `${action} (Space)`;
  }

  togglePause(): void {
    this.setPaused(!this.paused);
  }

  /** Whoever touches a bubble wants to see it move. */
  touch(): void {
    this.setPaused(false);
  }

  setView(index: number): void {
    this.picture.mode = index;
    divider.hidden = index === 0;
    element('legend').hidden = VIEWS[index] !== 'Thickness';
    element('split-name').textContent = VIEWS[index];
    this.redraw = true;
  }

  requestDraw(): void {
    this.redraw = true;
  }

  restart(): void {
    this.world.reset();
    this.setPaused(false);
  }

  pop(): void {
    this.world.popNext();
    this.touch();
  }

  /** Simulate a number of seconds at once and draw the result. */
  advance(seconds: number): void {
    for (let i = Math.round(seconds * 60); i > 0; i--) {
      this.world.advance(1 / 60);
    }
    this.draw();
  }

  draw(): void {
    const density = (this.resolution / 100) * Math.min(devicePixelRatio, 2);
    const [width, height] = [canvas.clientWidth, canvas.clientHeight].map((n) => Math.max(1, Math.round(n * density)));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    // Small pixels need fewer rays each.
    this.picture.samples = isPhone ? 1 : density > 1.4 ? 2 : 4;
    this.picture.draw(this.camera);
    this.updateCounts();
  }

  private updateCounts(): void {
    if (this.lastTriangles !== this.picture.triangleCount) {
      this.lastTriangles = this.picture.triangleCount;
      triangles.textContent = formatCount.format(this.lastTriangles);
    }
    const { films, foam } = this.world;
    const bubbles = films.reduce((sum, film) => sum + film.regions, foam.bubbles.length);
    if (bubbles !== this.lastBubbles) {
      this.lastBubbles = bubbles;
      element('total').textContent = formatCount.format(bubbles);
    }
  }

  frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    // Two pictures on their way are enough. More would only make the mouse lag.
    if (this.inFlight >= 2) {
      this.stats?.skip();
      return;
    }
    const seconds = Math.min(Math.max(now - this.lastTime, 0), 100) / 1000;
    this.lastTime = now;
    if (!this.paused) {
      const physicsStart = this.stats ? performance.now() : 0;
      this.world.advance(seconds, BUDGET);
      this.stats?.frame(now, this.world.time, performance.now() - physicsStart);
    }
    const cameraMoved = this.camera.update(seconds);
    if (this.paused && !cameraMoved && !this.redraw) {
      return;
    }
    this.redraw = false;
    this.draw();
    this.inFlight++;
    void this.gpu.device.queue.onSubmittedWorkDone().then(() => this.inFlight--);
  };
}

function remember(key: string, value: string): void {
  const url = new URL(location.href);
  url.searchParams.set(key, value);
  history.replaceState(null, '', url);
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
    const detail = requestedDetail(query);
    const world = new World(detail);
    const app = new App(gpu, world, await BubblePicture.create(gpu, world, canvas));
    Object.assign(window, { app }); // for the console and for tests

    connectPointer(canvas, app);
    const selectView = bubblePanel(
      {
        world,
        look: app.picture.look,
        views: VIEWS,
        setDetail: (name) => changeDetail(name, VIEWS[app.picture.mode]),
        resolutions,
        resolution: app.resolution,
        setResolution: (percent) => {
          app.resolution = percent;
          remember('resolution', String(percent));
          app.requestDraw();
        },
        setScene: (name) => location.assign(SCENE_PAGES[name]),
        update: () => app.requestDraw(),
        touch: () => app.touch(),
      },
      (index) => app.setView(index),
    );
    document.documentElement.style.setProperty('--pictures', `url(${pictures})`);
    connectSplit(divider, app.picture, () => app.requestDraw());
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
      if (/^[1-4]$/.test(event.key)) {
        selectView(Number(event.key) - 1);
      } else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) {
        app.togglePause();
      } else if (event.key.toLowerCase() === 'r') {
        app.restart();
      } else if (event.key.toLowerCase() === 'p') {
        app.pop();
      }
    });

    // Let the light on the steel settle before anybody sees it.
    while (app.picture.isSettling) {
      app.draw();
      await gpu.device.queue.onSubmittedWorkDone();
    }
    app.setPaused(true);
    app.ready = true;
    document.body.classList.remove('loading');
    if (detail === 'lite') {
      showLiteNotice('Bubble');
    }
    requestAnimationFrame(app.frame);
    await app.picture.complete(() => app.requestDraw());
  } catch (error) {
    fail(error);
  }
}

void start();
