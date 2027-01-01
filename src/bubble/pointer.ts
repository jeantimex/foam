/*
 * Mouse and touch: pull a bubble, poke it, pop it, touch the water, or move the camera.
 */

import { clamp } from '../core/math';
import { cross, type Camera, type Vec3 } from '../render/camera';
import type { Film } from './sim/film';
import type { SmallBubble } from './sim/foam';
import type { World } from './sim/world';
import { dot, eyeOf, rayThrough, sub } from './view';

const CLICK_PIXELS = 4;
const POKE_SPEED = 2.5;
/** Speed a click gives a small bubble */
const NUDGE = 0.6;
/** Longest time between the two clicks of a double click, and how far apart they may be */
const DOUBLE_MS = 350;
const DOUBLE_PIXELS = 24;

interface Hit {
  film: Film;
  vertex: number;
  triangle: number;
  distance: number;
}

/** Nearest film vertex under a ray */
export function pick(films: Film[], origin: Vec3, dir: Vec3): Hit | null {
  let best: Hit | null = null;
  for (const film of films) {
    const { x, triangles } = film;
    const at = (i: number): Vec3 => [x[i * 3], x[i * 3 + 1], x[i * 3 + 2]];
    for (let t = 0; t < triangles.length; t += 3) {
      const a = at(triangles[t]);
      const e1 = sub(at(triangles[t + 1]), a);
      const e2 = sub(at(triangles[t + 2]), a);
      const p = cross(dir, e2);
      const det = dot(e1, p);
      if (Math.abs(det) < 1e-12) {
        continue;
      }
      const s = sub(origin, a);
      const u = dot(s, p) / det;
      if (u < 0 || u > 1) {
        continue;
      }
      const q = cross(s, e1);
      const v = dot(dir, q) / det;
      if (v < 0 || u + v > 1) {
        continue;
      }
      const distance = dot(e2, q) / det;
      if (distance <= 0 || (best && distance >= best.distance)) {
        continue;
      }
      const corner = u > v ? (u > 1 - u - v ? 1 : 0) : v > 1 - u - v ? 2 : 0;
      best = { film, vertex: triangles[t + corner], triangle: t / 3, distance };
    }
  }
  return best;
}

/** Nearest small bubble under a ray, if it is closer than `limit` */
function pickSmall(bubbles: SmallBubble[], origin: Vec3, dir: Vec3, limit: number): SmallBubble | null {
  let best: SmallBubble | null = null;
  for (const b of bubbles) {
    const from = sub(origin, [b.x, 0, b.z]);
    const along = -dot(from, dir);
    const miss = dot(from, from) - along * along;
    if (miss > b.radius ** 2) {
      continue;
    }
    const distance = along - Math.sqrt(b.radius ** 2 - miss);
    if (distance < limit) {
      [best, limit] = [b, distance];
    }
  }
  return best;
}

interface App {
  readonly camera: Camera;
  readonly world: World;
  /** Something was touched that should move. */
  touch(): void;
}

export function connectPointer(canvas: HTMLCanvasElement, app: App): void {
  const { world, camera } = app;
  /** Fingers on the screen, or the mouse. */
  const pointers = new Map<number, { x: number; y: number }>();
  /** What the first of them does. */
  let active: { id: number; hit: Hit | null; grabbing: boolean; travel: number } | null = null;
  /** Whether the last finger that was lifted made a click. */
  let tapped = false;
  let lastClick = { time: -Infinity, x: 0, y: 0 };

  const gap = () => {
    const [a, b] = [...pointers.values()];
    return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  };
  const letGo = () => {
    for (const film of world.films) {
      film.grab = null;
    }
  };

  /** Whether this click follows closely on another. Remembers it for the next. */
  const isDouble = (e: PointerEvent): boolean => {
    const near = Math.hypot(e.clientX - lastClick.x, e.clientY - lastClick.y) < DOUBLE_PIXELS;
    const double = near && e.timeStamp - lastClick.time < DOUBLE_MS;
    lastClick = { time: double ? -Infinity : e.timeStamp, x: e.clientX, y: e.clientY };
    return double;
  };

  /** The eye, and the ray through the pointer. */
  const aim = (e: PointerEvent) => {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    const view = eyeOf(camera);
    const x = ((e.clientX - left) / width) * 2 - 1;
    const y = 1 - ((e.clientY - top) / height) * 2;
    return { ...view, ray: rayThrough(view, x, y, width / height) };
  };

  function drag(e: PointerEvent, held: Hit): void {
    const { eye, forward, ray } = aim(e);
    if (!active!.grabbing) {
      // Pick again: the mesh may have changed since the button went down.
      const hit = pick(world.films, eye, ray);
      if (!hit) {
        return;
      }
      active!.grabbing = true;
      hit.film.startGrab(hit.vertex);
      app.touch();
    }
    // Joining can hand the grab to a new film, so look it up every time.
    const grab = world.films.find((film) => film.grab)?.grab;
    if (!grab) {
      return;
    }
    // Follow the pointer in the plane facing the camera at the grabbed depth.
    const t = held.distance / Math.max(0.2, dot(ray, forward));
    grab.target = [eye[0] + ray[0] * t, Math.max(0, eye[1] + ray[1] * t), eye[2] + ray[2] * t];
  }

  function click(e: PointerEvent): void {
    const { eye, ray } = aim(e);
    const hit = pick(world.films, eye, ray);
    const small = pickSmall(world.foam.bubbles, eye, ray, hit?.distance ?? Infinity);
    const double = isDouble(e);
    if (small && double) {
      world.popSmall(small);
    } else if (small) {
      // Away from the eye
      small.vx += ray[0] * NUDGE;
      small.vz += ray[2] * NUDGE;
    } else if (hit && double) {
      world.pop(hit.film, hit.triangle);
    } else if (hit) {
      hit.film.poke(hit.vertex, POKE_SPEED);
    } else if (ray[1] < 0) {
      world.water.drop(eye[0] - (ray[0] * eye[1]) / ray[1], eye[2] - (ray[2] * eye[1]) / ray[1]);
    }
    app.touch();
  }

  canvas.addEventListener('pointerdown', (e) => {
    camera.beginDrag();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size > 1) {
      // Two fingers move the camera only.
      letGo();
      active = null;
      return;
    }
    const { eye, forward, ray } = aim(e);
    const hit = pick(world.films, eye, ray);
    if (hit) {
      // Depth along the view axis is the same all over the plane in which the bubble is dragged.
      hit.distance *= dot(ray, forward);
    }
    active = { id: e.pointerId, hit, grabbing: false, travel: 0 };
  });

  canvas.addEventListener('pointermove', (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) {
      return;
    }
    const before = pointers.size > 1 ? gap() : 1;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size > 1) {
      camera.zoom(before / gap());
      return;
    }
    if (active?.id !== e.pointerId) {
      return;
    }
    const [dx, dy] = [e.clientX - last.x, e.clientY - last.y];
    active.travel += Math.hypot(dx, dy);
    if (!active.hit) {
      camera.drag(dx, dy, e.timeStamp);
    } else if (active.travel >= CLICK_PIXELS) {
      drag(e, active.hit);
    }
  });

  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (active?.id !== e.pointerId) {
      return;
    }
    letGo();
    tapped = e.type === 'pointerup' && !active.grabbing && active.travel < CLICK_PIXELS;
    if (tapped) {
      click(e);
    } else if (!active.hit && e.type === 'pointerup') {
      camera.releaseDrag(e.timeStamp);
    }
    active = null;
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('lostpointercapture', release);

  // A double tap pops a bubble and must not zoom the page. Safari does not always respect `touch-action: none`.
  // Pointer events come all the same.
  canvas.addEventListener(
    'touchend',
    (e) => {
      if (tapped && e.cancelable) {
        e.preventDefault();
      }
      tapped = false;
    },
    { passive: false },
  );

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const units = e.deltaMode === 1 ? 16 : 1;
      camera.zoom(Math.exp(clamp(e.deltaY * units * (e.ctrlKey ? 0.01 : 0.0015), -1, 1)));
    },
    { passive: false },
  );
}
