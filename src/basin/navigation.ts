import { clamp } from '../core/math';
import type { Camera, Vec3 } from '../render/camera';
import { Picture } from './picture';
import type { Tank } from './tank';

interface Point {
  x: number;
  y: number;
}

interface Scene {
  readonly playing: boolean;
  readonly camera?: Camera;
  takeCamera(): Camera;
  picture: Picture;
  tank: Tank;
}

export function connectPointer(canvas: HTMLCanvasElement, app: Scene): void {
  const pointers = new Map<number, Point>();
  const point = (e: MouseEvent) => ({ x: e.clientX, y: e.clientY });
  const pinch = () => {
    const [a, b] = [...pointers.values()] as [Point, Point];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };

  // The front pass already knows where each ray meets the water, chute or floor.
  // Reuse that depth throughout a gesture instead of reading back every move.
  async function pick(at: Point, camera: Camera) {
    const u = at.x / canvas.clientWidth;
    const v = at.y / canvas.clientHeight;
    const aspect = canvas.clientWidth / canvas.clientHeight;
    const half = Picture.tanHalfHeight(aspect);
    const x = (2 * u - 1) * aspect * half;
    const y = (1 - 2 * v) * half;
    const { eye, forward, right, up } = camera;
    const distance = await app.picture.pick(u, v);
    const depth = distance / Math.hypot(x, y, 1);
    if (!(depth > 0 && depth < 10)) {
      return camera.goal.target[2];
    }
    camera.focusDepth(depth);
    return eye[2] + depth * (forward[2] + right[2] * x + up[2] * y);
  }

  // Keep the picked point under the cursor as both distance and target ease.
  function move(camera: Camera, from: Point, to: Point, factor: number) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const scale = (2 * Picture.tanHalfHeight(w / h)) / h;
    const before = camera.goal.distance;
    camera.zoom(factor);
    const after = camera.goal.distance;
    camera.pan(
      scale * ((from.x - w / 2) * before - (to.x - w / 2) * after),
      scale * ((h / 2 - from.y) * before - (h / 2 - to.y) * after),
    );
  }

  let gesture: Promise<number> | undefined;
  let wheel: { at: Point; time: number; camera: Camera; ready: Promise<number> } | undefined;
  let lastTime = 0;
  let filteredVelocity: Vec3 = [0, 0, 0];
  canvas.addEventListener('pointerdown', (event) => {
    app.takeCamera().beginDrag();
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, point(event));
    lastTime = event.timeStamp;
    filteredVelocity = [0, 0, 0];
    wheel = undefined;
    gesture = undefined;
  });
  canvas.addEventListener('pointermove', async (event) => {
    const last = pointers.get(event.pointerId);
    const camera = app.camera;
    if (!last || !camera) {
      return;
    }
    const before = pointers.size === 2 ? pinch() : undefined;
    const here = point(event);
    pointers.set(event.pointerId, here);
    const dt = Math.max((event.timeStamp - lastTime) / 1000, 1 / 240);
    lastTime = event.timeStamp;
    if (before) {
      const after = pinch();
      await (gesture ??= pick(before, camera));
      move(camera, before, after, before.gap / after.gap);
    } else if (event.buttons & 2) {
      const height = await (gesture ??= pick(last, camera));
      stir(camera, last, here, height, dt);
    } else if (!event.shiftKey || event.buttons & 4) {
      await (gesture ??= pick(last, camera));
      const { clientWidth: w, clientHeight: h } = canvas;
      const scale = (2 * Picture.tanHalfHeight(w / h) * camera.goal.distance) / h;
      camera.drag(here.x - last.x, here.y - last.y, event.timeStamp, scale);
    } else {
      camera.drag(here.x - last.x, here.y - last.y, event.timeStamp);
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    canvas.addEventListener(type, async (event) => {
      if (!pointers.delete(event.pointerId)) {
        return;
      }
      const pending = gesture;
      gesture = undefined;
      if (pointers.size === 0 && type === 'pointerup') {
        // A short flick can end before the first depth read completes.
        await pending;
        if (!pointers.size) {
          app.camera?.releaseDrag(event.timeStamp);
        }
      }
    });
  }
  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  canvas.addEventListener(
    'wheel',
    async (event) => {
      event.preventDefault();
      if (!event.deltaY || (!app.camera && !app.playing)) {
        return;
      }
      const camera = app.takeCamera();
      const at = point(event);
      if (
        !wheel ||
        wheel.camera !== camera ||
        event.timeStamp - wheel.time > 180 ||
        Math.hypot(at.x - wheel.at.x, at.y - wheel.at.y) > 8
      ) {
        wheel = { at, time: event.timeStamp, camera, ready: pick(at, camera) };
      }
      wheel.time = event.timeStamp;
      const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
      await wheel.ready;
      move(camera, at, at, Math.exp(clamp(event.deltaY * units * (event.ctrlKey ? 0.01 : 0.0015), -1, 1)));
    },
    { passive: false },
  );

  canvas.addEventListener('dblclick', async (event) => {
    const camera = app.takeCamera();
    const at = point(event);
    await pick(at, camera);
    move(camera, at, { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }, 0.55);
  });

  function stir(camera: Camera, from: Point, to: Point, height: number, dt: number) {
    const { clientWidth: w, clientHeight: h } = canvas;
    camera.fov = 2 * Math.atan(Picture.tanHalfHeight(w / h));
    const hit = (p: Point) => camera.hit((2 * p.x) / w - 1, 1 - (2 * p.y) / h, w / h, height);
    const here = hit(to);
    const last = hit(from);
    if (here && last) {
      // Average the first few samples so a single pixel can't launch a wave.
      const blend = 1 - Math.exp(-dt / 0.045);
      filteredVelocity = here.map((p, i) => {
        const speed = clamp((p - last[i]!) / dt, -2.5, 2.5);
        return filteredVelocity[i]! + blend * (speed - filteredVelocity[i]!);
      }) as Vec3;
      app.tank.stir = { position: here, velocity: filteredVelocity, strength: 0.5 };
    }
  }
}
