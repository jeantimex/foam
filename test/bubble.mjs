/** The bubble scene: two bubbles join and merge, pop and leave drops behind, and stay whole at any tension. */
import assert from 'node:assert/strict';
import { start } from './harness.mjs';

const lite = process.argv.includes('--lite');
const session = await start(lite ? '/bubble.html?details=lite' : '/bubble.html');
try {
  const { page } = session;
  if (lite) {
    assert.match(
      await page.$eval('#quality-message', (message) => message.textContent),
      /You are viewing the Lite version/,
    );
    await page.click('#quality-close');
    assert.equal(await page.$eval('#quality-notice', (notice) => notice.hidden), true);
  } else {
    assert.equal(await page.$('#quality-notice'), null);
  }
  assert.equal(await page.$eval('h1', (title) => title.textContent), 'Bubble');
  assert.equal(await page.$eval('#play', (button) => button.ariaLabel), 'Play', 'it waits for Play');
  assert.equal(await page.evaluate(() => app.world.time), 0);

  // Isolate two small domes, then bring them together to add one shared wall.
  const counts = await page.evaluate(async () => {
    const { foam } = app.world;
    const original = foam.bubbles;
    const read = () => {
      app.draw();
      return Number(document.getElementById('triangles').textContent.replaceAll(',', ''));
    };
    foam.bubbles = [0, 1].map((x) => ({ ...original[0], x, z: 0, radius: 0.2 }));
    const apart = read();
    foam.bubbles[1].x = 0.3;
    const touching = read();
    const vertices = async () => new Float32Array(await readBuffer(app.picture.foam.vertices));
    const mesh = await vertices();
    // The two domes come first, then a semicircular wall halfway between their centres.
    const active = [];
    for (let i = 0; i < mesh.length; i += 9) {
      if (mesh[i + 8] === 1) {
        active.push(i);
      }
    }
    const wall = active.slice(-14).every((i) => Math.abs(mesh[i] - 0.15) < 1e-6 && mesh[i + 3] === 1);
    foam.bubbles = [];
    read();
    const cleared = (await vertices()).every((value) => value === 0);
    foam.bubbles = original;
    const restored = read();
    return { apart, touching, restored, vertices: active.length, wall, cleared };
  });
  const large = lite ? 19 ** 2 + 15 ** 2 : 25 ** 2 + 20 ** 2;
  assert.equal(counts.apart, 6 * (large + 2 * (lite ? 6 : 8) ** 2));
  assert.equal(counts.touching, counts.apart + 12);
  assert.ok(counts.restored > counts.touching);
  const rings = lite ? 6 : 8;
  assert.equal(counts.vertices, 2 * (1 + 3 * rings * (rings + 1)) + 14);
  assert.ok(counts.wall, 'the shared wall bisects the two domes');
  assert.ok(counts.cleared, 'removed bubbles and walls leave no stale vertices');

  assert.deepEqual(
    await page.evaluate(() => app.world.films.map((film) => film.count)),
    lite ? [1141, 721] : [1951, 1261],
  );
  await page.evaluate(() => {
    /** Simulate at 60 steps a second. `look` is called after each. */
    window.run = (seconds, look = () => {}) => {
      for (let i = 0; i < seconds * 60; i++) {
        app.world.advance(1 / 60);
        look(i);
      }
    };
    /** How far a point on the water is inside a film, or 0. The waterline need not be round: merging bubbles have a waist. */
    window.depth = ({ x, waterline, waterlineIsWall }, px, pz) => {
      let [inside, nearest] = [false, Infinity];
      waterlineIsWall.forEach((isWall, edge) => {
        if (isWall) {
          return;
        }
        const [a, b] = [waterline[edge * 2] * 3, waterline[edge * 2 + 1] * 3];
        const [ax, az, dx, dz] = [x[a], x[a + 2], x[b] - x[a], x[b + 2] - x[a + 2]];
        const along = Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)));
        nearest = Math.min(nearest, Math.hypot(px - ax - along * dx, pz - az - along * dz));
        if (az > pz !== az + dz > pz && px < ax + ((pz - az) / dz) * dx) {
          inside = !inside;
        }
      });
      return inside ? nearest : 0;
    };
    /** Air in all large bubbles. */
    window.air = () => app.world.films.reduce((sum, film) => sum + film.volumes.reduce((a, b) => a + b, 0), 0);
  });

  // Drops and the plain views come after the first picture.
  await page.waitForFunction(() => app.picture.isComplete, { timeout: 90_000 });

  // Lite takes fewer film steps while covering the same elapsed time, even at higher tension.
  const rates = await page.evaluate(() => {
    const world = new app.world.constructor(app.world.detail);
    const film = world.films[0];
    const step = film.step.bind(film);
    const durations = [];
    film.step = (dt, ...args) => {
      durations.push(dt);
      step(dt, ...args);
    };
    return [6.5, 14].map((tension) => {
      world.params.tension = tension;
      durations.length = 0;
      world.advance(1 / 60);
      return [durations.length, durations.reduce((sum, dt) => sum + dt, 0)];
    });
  });
  assert.deepEqual(
    rates.map(([steps]) => steps),
    lite ? [4, 8] : [8, 16],
  );
  assert.ok(rates.every(([, seconds]) => Math.abs(seconds - 1 / 60) < 1e-10));

  // The two drift together, share a wall, and become one with the air of both. Small bubbles stay outside.
  const merging = await page.evaluate(() => {
    const { world } = app;
    const { films } = world;
    const before = { films: films.length, air: air(), small: world.foam.bubbles.length };
    let wall = false;
    let deepest = 0;
    run(8, () => {
      wall ||= world.hasWall;
      for (const film of world.films) {
        for (const small of world.foam.bubbles) {
          deepest = Math.max(deepest, depth(film, small.x, small.z));
        }
      }
    });
    return { before, wall, deepest, films: world.films.length, wallLeft: world.hasWall, air: air() };
  });
  console.log(merging);
  assert.equal(merging.before.films, 2);
  assert.ok(merging.before.small > 20, 'small bubbles float around them');
  assert.ok(merging.wall, 'they share a wall');
  assert.deepEqual([merging.films, merging.wallLeft], [1, false], 'they become one');
  assert.ok(Math.abs(merging.air / merging.before.air - 1) < 0.03, 'no air is lost');
  // Two large bubbles that close in on a tiny one squeeze it for a moment before it slips out.
  assert.ok(merging.deepest < 0.03, 'small bubbles stay outside');

  // A bubble that pops turns into drops, which fall back, and leaves one or two tiny bubbles.
  const popping = await page.evaluate(() => {
    const { world } = app;
    const small = new Set(world.foam.bubbles);
    world.popNext();
    let drops = 0;
    run(4, () => (drops = Math.max(drops, world.spray.count)));
    const left = world.foam.bubbles.filter((bubble) => !small.has(bubble)).map((bubble) => bubble.radius);
    return {
      drops,
      impacts: world.spray.impactCount,
      flying: world.spray.count,
      films: world.films.length,
      bursts: world.bursts.length,
      left,
    };
  });
  console.log(popping);
  assert.ok(popping.impacts > 0);
  assert.ok(popping.drops > 50, 'it turns into drops');
  assert.deepEqual([popping.flying, popping.films, popping.bursts], [0, 0, 0], 'all of it is gone');
  assert.ok(popping.left.length >= 1 && popping.left.length <= 2 && Math.max(...popping.left) < 0.08, 'little is left');

  // A film that is torn to shreds has far more area than half a ball with the same air.
  const worst = await page.evaluate(() => {
    const { world } = app;
    world.reset();
    Object.assign(world.params, { tension: 14, damping: 0 });
    let most = 0;
    run(6, () => {
      for (const film of world.films) {
        const size = film.area / (2 * Math.PI * film.radius ** 2);
        most = Math.max(most, Number.isFinite(size) ? size : 1e9);
      }
    });
    Object.assign(world.params, { tension: 6.5, damping: 1.6 });
    world.reset();
    return most;
  });
  assert.equal(await page.evaluate(() => app.world.spray.impactCount), 0);
  console.log({ worst });
  assert.ok(worst < 1.4, 'the film holds at the highest tension');

  // Each view changes the picture to the right of the divider, and only there.
  const pictures = [];
  for (const [key, name] of ['Beauty', 'Clay', 'Mesh', 'Thickness'].entries()) {
    await page.keyboard.press(String(key + 1));
    const state = await page.evaluate(() => {
      app.draw();
      // Read the canvas in the same task that drew it.
      const copy = new OffscreenCanvas(200, 100);
      const context = copy.getContext('2d');
      context.drawImage(document.getElementById('view'), 0, 0, 200, 100);
      const mean = (x) => {
        const { data } = context.getImageData(x, 0, 80, 100);
        return [0, 1, 2].map((c) => data.reduce((sum, value, i) => sum + (i % 4 === c ? value : 0), 0) / 8000);
      };
      return {
        left: mean(0),
        right: mean(120),
        chosen: document.querySelector('.basin-views [aria-pressed="true"]').textContent,
        divided: !document.getElementById('split').hidden,
        legend: !document.getElementById('legend').hidden,
      };
    });
    assert.deepEqual([state.chosen, state.divided, state.legend], [name, key > 0, key === 3]);
    pictures.push(state);
  }
  const apart = (a, b) => Math.max(...a.map((value, i) => Math.abs(value - b[i])));
  pictures.forEach((picture, i) => {
    assert.ok(apart(picture.left, pictures[0].left) < 1, 'Beauty stays on the left');
    assert.ok(i === 0 || apart(picture.right, pictures[i - 1].right) > 5, 'the right side changes');
  });
  await page.keyboard.press('1');

  // Drag the floor to look around. A double click on a bubble pops it, and starts playing.
  const eye = () => page.evaluate(() => app.camera.eye);
  const moved = (from, far) =>
    page.waitForFunction(
      (old, wanted) => Math.hypot(...app.camera.eye.map((value, i) => value - old[i])) > 0.1 === wanted,
      {},
      from,
      far,
    );
  const opening = await eye();
  await page.mouse.move(150, 320);
  await page.mouse.down();
  await page.mouse.move(220, 320, { steps: 5 });
  const yaw = () => page.evaluate(() => Math.atan2(app.camera.right[1], app.camera.right[0]));
  const held = await yaw();
  assert.ok(Math.abs(held - (0.4 - 70 * 0.004)) < 1e-6, 'the entire drag is applied before release');
  await new Promise((resolve) => setTimeout(resolve, 140));
  await page.mouse.up();
  assert.ok(
    Math.abs((await page.evaluate(() => app.camera.goal.yaw)) - held) < 1e-6,
    'lifting after a hold leaves no glide',
  );
  await moved(opening, true);
  await page.mouse.down();
  await page.mouse.move(250, 320);
  await page.mouse.up();
  await page.waitForFunction(() => app.camera.right[1] < -0.001, { timeout: 2000 });
  await page.mouse.down();
  const caught = await yaw();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await yaw(), caught, 'a new touch stops the release glide');
  await page.mouse.move(260, 320);
  await page.mouse.up();
  assert.equal(await page.$eval('#play', (button) => button.ariaLabel), 'Play', 'looking around does not start it');
  await page.evaluate(() => app.camera.home());
  await page.waitForFunction(() => !app.camera.update(0));
  const [x, y] = await page.evaluate(() => {
    // Where the middle of a bubble's near side is on the screen
    const [cx, cz] = app.world.films[0].center();
    const { eye, forward, right, up } = app.camera;
    const scale = 0.5307 / 4;
    const place = [cx * scale - 0.0237, -cz * scale, 0.1];
    const along = (axis) => place.reduce((sum, value, i) => sum + (value - eye[i]) * axis[i], 0);
    const size = innerHeight / 2 / Math.tan((16 * Math.PI) / 180) / along(forward);
    return [innerWidth / 2 + along(right) * size, innerHeight / 2 - along(up) * size];
  });
  await page.mouse.click(x, y, { count: 2 });
  await page.waitForFunction(() => app.world.films.length === 1);
  assert.equal(await page.$eval('#play', (button) => button.ariaLabel), 'Pause');

  const press = (name) =>
    Promise.all([
      page.waitForNavigation(),
      page.evaluate((label) => {
        [...document.querySelectorAll('.choices button')].find((b) => b.textContent === label).click();
      }, name),
    ]);
  await press('Glass');
  await page.waitForFunction(() => window.app?.ready && app.pour, { timeout: 90_000 });
  await press('Bubble');
  await page.waitForFunction(() => window.app?.picture?.isComplete && app.world, { timeout: 90_000 });
  assert.equal(await page.evaluate(() => app.world.detail), 'medium');
  await press('High');
  await page.waitForFunction(() => window.app?.ready, { timeout: 90_000 });
  assert.equal(await page.evaluate(() => app.world.detail), 'high');
  assert.deepEqual(session.errors, []);
} finally {
  await session.close();
}
