/** The glass scene: it fills to its level and stays there, bubbles form under water and rise, and scenes can be switched. */
import assert from 'node:assert/strict';
import { start } from './harness.mjs';

const session = await start('/glass.html?details=lite');
try {
  const { page } = session;
  assert.match(
    await page.$eval('#quality-message', (message) => message.textContent),
    /You are viewing the Lite version/,
  );
  await page.click('#quality-close');
  assert.equal(await page.$eval('#quality-notice', (notice) => notice.hidden), true);
  const look = (seconds) =>
    page.evaluate(async (until) => {
      const { pour, gpu } = app;
      while (pour.time < until) {
        pour.step();
        if (pour.steps % 40 === 0) {
          await gpu.device.queue.onSubmittedWorkDone();
        }
      }
      app.draw(true);
      const { dx } = pour.quality;
      const [columns, , layers] = pour.gridSize; // heights run fastest, then x
      const fill = new Float32Array(await readBuffer(pour.resources.fillLevels));
      let [inside, outside, top] = [0, 0, 0];
      fill.forEach((value, i) => {
        const x = ((Math.floor(i / layers) % columns) + 0.5) * dx - 0.62;
        const y = (Math.floor(i / (columns * layers)) + 0.5) * dx - 0.46;
        const z = ((i % layers) + 0.5) * dx - 0.04;
        if (value > 0.5 && z < 1.1) {
          if (Math.hypot(x, y) < 0.3) {
            inside += value * dx ** 3 * 1000;
            top = Math.max(top, z);
          } else {
            outside++;
          }
        }
      });
      const fizz = new Float32Array(await readBuffer(pour.resources.fizz));
      const heights = [];
      for (let i = 0; i < fizz.length; i += 8) {
        if (fizz[i + 3] > 0) {
          heights.push(fizz[i + 2] - 0.04);
        }
      }
      const { pouring, delivered } = pour;
      return { inside, outside, top, pouring, delivered, bubbles: heights.length, highest: Math.max(0, ...heights) };
    }, seconds);

  assert.equal(await page.$eval('h1', (title) => title.textContent), 'Glass');
  assert.equal(await page.$eval('#play', (button) => button.ariaLabel), 'Play', 'it waits for Play');
  assert.equal(await page.evaluate(() => app.pour.steps), 0);
  await page.evaluate(() => app.pour.reset());
  const early = await look(2.5);
  await page.waitForFunction(() => parseInt(document.getElementById('n-foam').textContent, 10) > 0);
  assert.match(await page.$eval('#n-water', (n) => n.textContent), /K$/, 'the page counts the particles');
  const busiest = await look(4.2); // shortly before the stream ends
  const settled = await look(9);
  console.log({ early, busiest, settled });
  assert.ok(early.pouring && early.bubbles > 50, 'the stream drags in bubbles');
  assert.equal(settled.pouring, false, 'the stream stops by itself');
  assert.ok(settled.top > 0.82 && settled.top < 1.06, 'the glass is as full as asked for');
  assert.ok(settled.inside > 0.8 * settled.delivered, 'no water is lost');
  assert.ok(settled.outside < 20, 'the glass does not leak');
  assert.ok(settled.bubbles < busiest.bubbles && settled.highest < settled.top + 0.06, 'bubbles rise and burst');

  // Two bubbles that touch become one with the gas of both. Two that do not touch, or may not merge, stay apart.
  const pair = (gap, merging) =>
    page.evaluate(
      async (apart, strength) => {
        const { pour, gpu } = app;
        pour.reset();
        pour.foam.mergeRate = strength;
        pour.step(); // sends the setting
        const { fizz } = pour.resources;
        const { queue } = gpu.device;
        queue.writeBuffer(fizz, 0, new Float32Array(fizz.size / 4));
        queue.writeBuffer(
          fizz,
          0,
          new Float32Array([0.6, 0.4, 0.5, 0.003, 0, 0, 0, 1, 0.6 + apart, 0.4, 0.5, 0.004, 0, 0, 0, 1]),
        );
        for (let i = 0; i < 60; i++) {
          // The place in the grid of pairs changes with the number of the step.
          pour.steps++;
          pour.upload();
          const encoder = gpu.device.createCommandEncoder();
          const pass = encoder.beginComputePass();
          gpu.run(pass, pour.kernels.pairFizz, pour.resources, [pour.quality.bubbles]);
          gpu.run(pass, pour.kernels.mergeFizz, pour.resources, [16384]);
          pass.end();
          queue.submit([encoder.finish()]);
        }
        const data = new Float32Array(await readBuffer(fizz));
        return [data[3], data[11]].filter((radius) => radius > 0).map((radius) => +(radius * 1000).toFixed(2));
      },
      gap,
      merging,
    );
  assert.deepEqual(await pair(0.005, 1000), [4.5], 'the gas of both is kept'); // (3³ + 4³)^(1/3)
  assert.deepEqual(await pair(0.009, 1000), [3, 4]);
  assert.deepEqual(await pair(0.005, 0), [3, 4]);

  // Foam is a value: with it, bubbles stay at the surface and make room for each other. Without it, they burst there.
  const surfaced = (holds) =>
    page.evaluate(async (on) => {
      const { pour } = app;
      Object.assign(pour.foam, { holds: on, mergeRate: 1 });
      pour.updateSettings();
      pour.reset();
      app.advance(10); // long after the pour, when hardly any new bubbles arrive
      const data = new Float32Array(await readBuffer(pour.resources.fizz));
      const floating = [];
      for (let i = 0; i < data.length; i += 8) {
        // Life only runs out at the surface.
        if (data[i + 3] > 0 && data[i + 7] < 0.98) {
          floating.push(data.subarray(i, i + 4));
        }
      }
      let buried = 0;
      for (const a of floating) {
        buried += floating.some(
          (b) => a !== b && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.4 * (a[3] + b[3]),
        );
      }
      return { count: floating.length, buried };
    }, holds);
  const foam = { on: await surfaced(true), off: await surfaced(false) };
  console.log(foam);
  assert.ok(foam.on.count > 250 && foam.on.count > 5 * foam.off.count, 'foam stays');
  assert.ok(foam.on.buried < 0.1 * foam.on.count, 'bubbles in foam make room for each other');
  await page.evaluate(() => app.pour.reset());

  // Each view changes the picture to the right of the divider, and only there. The water stands still meanwhile.
  await page.evaluate(() => app.advance(2.5));
  await page.waitForSelector('#panel .basin-views');
  const before = await page.evaluate(() => app.pour.steps);
  const pictures = [];
  for (const [key, name] of ['Beauty', 'Clay', 'Particles'].entries()) {
    await page.keyboard.press(String(key + 1));
    const state = await page.evaluate(async () => {
      app.draw(false);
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
        mode: app.picture.mode,
        chosen: document.querySelector('.basin-views [aria-pressed="true"]').textContent,
        divided: !document.getElementById('split').hidden,
        slider: !document.getElementById('foam-help-particleSize').previousElementSibling.hidden,
      };
    });
    assert.deepEqual([state.mode, state.chosen, state.divided, state.slider], [key, name, key > 0, key === 2]);
    pictures.push(state);
  }
  const apart = (a, b) => Math.max(...a.map((value, i) => Math.abs(value - b[i])));
  const [beauty, clay, grains] = pictures;
  assert.ok(apart(beauty.left, clay.left) < 1 && apart(beauty.left, grains.left) < 1, 'Beauty stays on the left');
  assert.ok(apart(beauty.right, clay.right) > 5 && apart(clay.right, grains.right) > 5, 'the right side changes');
  assert.equal(await page.evaluate(() => app.pour.steps), before);
  await page.keyboard.press('1');

  const width = () => page.$eval('canvas', (view) => view.width);
  const full = await width();
  await page.evaluate(() =>
    [...document.querySelectorAll('.choices button')].find((b) => b.textContent === '50%').click(),
  );
  await page.waitForFunction((half) => document.querySelector('canvas').width === half, {}, Math.round(full / 2));

  const press = (name) =>
    Promise.all([
      page.waitForNavigation(),
      page.evaluate((label) => {
        [...document.querySelectorAll('.choices button')].find((b) => b.textContent === label).click();
      }, name),
    ]);
  // Both scenes have the same settings in the same order. Those that a scene cannot use are greyed out and say why.
  const lines = () =>
    page.$$eval('#panel .lil-controller:not(.lil-title)', (all) =>
      all
        .filter((line) => line.querySelector('.lil-name'))
        .map((line) => ({
          name: line.querySelector('.lil-name').textContent,
          off: line.classList.contains('lil-disabled'),
          help: line.nextElementSibling?.textContent ?? '',
        })),
    );
  const selectedDetail = () =>
    page.$$eval(
      '.choices',
      (fields) =>
        fields
          .find((field) => field.querySelector('legend').textContent === 'Detail')
          .querySelector('[aria-pressed="true"]').textContent,
    );
  const here = await lines();
  assert.ok(here.length > 40, 'the settings are found');
  assert.ok(here.every(({ off, name, help }) => !off || name === 'FLIP damping' || help.startsWith('Only in Basin')));
  await press('Basin');
  await page.waitForFunction(() => window.app?.ready, { timeout: 90_000 });
  assert.equal(await page.evaluate(() => app.tank.isTap), false);
  assert.equal(await selectedDetail(), 'Medium');
  const there = await lines();
  assert.deepEqual(
    there.map(({ name }) => name),
    here.map(({ name }) => name),
  );
  assert.deepEqual(
    there.filter(({ off }) => off).map(({ name }) => name),
    ['FLIP damping', 'Dispersion'],
  );
  await press('Glass');
  await page.waitForFunction(() => window.app?.ready && app.pour, { timeout: 90_000 });
  assert.equal(await selectedDetail(), 'Medium');
  await press('Low');
  await page.waitForFunction(() => window.app?.ready && app.pour, { timeout: 90_000 });
  assert.equal(await selectedDetail(), 'Low');
  assert.equal(new URL(page.url()).searchParams.get('detail'), 'low');
  assert.deepEqual(session.errors, []);
} finally {
  await session.close();
}
