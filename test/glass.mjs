/** The glass scene: it fills to its level and stays there, bubbles form under water and rise, and scenes can be switched. */
import assert from 'node:assert/strict';
import { start } from './harness.mjs';

const session = await start('/glass.html?detail=lite');
try {
  const { page } = session;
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
  await press('Basin');
  await page.waitForFunction(() => window.app?.ready, { timeout: 90_000 });
  assert.equal(await page.evaluate(() => app.tank.isTap), false);
  await press('Glass');
  await page.waitForFunction(() => window.app?.ready && app.pour, { timeout: 90_000 });
  assert.deepEqual(session.errors, []);
} finally {
  await session.close();
}
