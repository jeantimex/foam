/** Check camera control, view comparisons, droplet contact and bubble merging in foam. */
import assert from 'node:assert/strict';
import { installHelpers, start } from './harness.mjs';

const session = await start();
try {
  const { page } = session;
  assert.match(
    await page.$eval('#quality-message', (message) => message.textContent),
    /You are viewing the Lite version/,
  );
  const gear = '#panel > .lil-title';
  assert.equal(await page.$eval(gear, (button) => button.getAttribute('aria-expanded')), 'false');
  await page.click(gear);
  await page.waitForSelector('#panel:not(.lil-closed) .basin-views', { visible: true });
  await page.click(gear);
  await page.waitForSelector('#panel.lil-closed');
  const eye = () => page.evaluate(() => app.view.eye);
  const opening = await eye();
  await page.mouse.move(240, 180);
  await page.mouse.wheel({ deltaY: 80 });
  await page.click('#play');
  await page.waitForFunction(() => app.tank.time >= 0.1);
  assert.notDeepEqual(await eye(), opening);
  assert.equal(await page.evaluate(() => !!app.camera), false);

  await page.mouse.click(240, 180);
  const { stopped, clickedAt } = await page.evaluate(() => ({ stopped: app.camera.eye, clickedAt: app.tank.time }));
  await page.waitForFunction((t) => app.tank.time > t + 0.1, {}, clickedAt);
  assert.deepEqual(await eye(), stopped);
  await page.click('#replay');
  await page.evaluate(() => app.setPaused(true));
  assert.equal(await page.evaluate(() => !!app.camera), false);

  // Compare the paused display with live records independently of the draw counters.
  const liveCounts = await page.evaluate(async () => {
    app.advance(2);
    const { particles, whitewater } = app.tank.resources;
    const liquid = new Float32Array(await readBuffer(particles));
    const foam = new Float32Array(await readBuffer(whitewater));
    const bits = new Uint32Array(foam.buffer);
    const totals = [0, 0, 0];
    for (let i = 0; i < liquid.length; i += 4) {
      if (liquid[i] > 0) {
        totals[0]++;
      }
    }
    for (let i = 0; i < foam.length; i += 8) {
      if (foam[i + 3] > 0) {
        totals[(bits[i + 7] & 3) === 0 ? 2 : 1]++;
      }
    }
    return totals;
  });
  const expected = liveCounts.reduce((sum, count) => sum + count, 0).toLocaleString('en-US');
  await page.waitForFunction((n) => document.getElementById('total').textContent === n, {}, expected);
  const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
  assert.deepEqual(
    await page.$$eval('#census li span', (spans) => spans.map((span) => span.textContent)),
    liveCounts.map(compact.format),
  );

  const views = await page.evaluate(async () => {
    app.advance(0.25);
    const time = app.tank.time;
    const buttons = [...document.querySelectorAll('.basin-views button')];
    const selected = [];
    const sizes = [];
    const adjust = (name, value) => {
      const input = document.querySelector(`input[aria-describedby="foam-help-${name}"]`);
      input.value = String(value);
      input.dispatchEvent(new Event('input'));
    };
    const divider = document.getElementById('split');
    for (const button of buttons) {
      button.click();
      if (app.picture.mode === 2) {
        for (const size of [0, 0.25, 0.45]) {
          adjust('particleSize', size);
          app.advance(0);
          sizes.push(app.tank.water.particleSize);
        }
      }
      app.advance(0);
      await app.gpu.device.queue.onSubmittedWorkDone();
      selected.push([app.picture.mode, button.textContent, button.getAttribute('aria-pressed'), divider.hidden]);
    }
    const splits = [];
    for (const key of ['End', 'Home', 'ArrowRight']) {
      divider.dispatchEvent(new KeyboardEvent('keydown', { key }));
      splits.push(app.picture.split);
      app.advance(0);
    }
    divider.dispatchEvent(new MouseEvent('dblclick'));
    splits.push(app.picture.split);
    buttons[0].click();
    const coverage = [0, 0.5, 2, 1].map((amount) => {
      adjust('coverage', amount);
      app.advance(0);
      return app.tank.foam.coverage;
    });
    await app.gpu.device.queue.onSubmittedWorkDone();
    return { selected, splits, sizes, coverage, hidden: divider.hidden, elapsed: app.tank.time - time };
  });
  assert.deepEqual(views.sizes, [0, 0.25, 0.45]);
  assert.deepEqual(views.coverage, [0, 0.5, 2, 1]);
  assert.deepEqual(views.splits, [1, 0, 0.02, 0.5]);
  assert.ok(views.hidden);
  assert.equal(views.elapsed, 0);
  assert.deepEqual(
    views.selected,
    ['Beauty', 'Clay', 'Particles', 'Wetness', 'Mesh'].map((name, i) => [i, name, 'true', i === 0]),
  );
  // Foam is a value: without it, bubbles burst at the surface and no caps form.
  const switched = await page.evaluate(async () => {
    const { tank } = app;
    const measure = async (holds) => {
      tank.foam.holds = holds;
      tank.updateSettings();
      tank.reset();
      app.advance(8);
      const floats = new Float32Array(await readBuffer(tank.resources.whitewater));
      const bits = new Uint32Array(floats.buffer);
      const caps = new Float32Array(await readBuffer(tank.resources.pits));
      let foam = 0;
      for (let i = 0; i < bits.length; i += 8) {
        foam += floats[i + 3] > 0 && (bits[i + 7] & 3) === 1;
      }
      return { foam, caps: caps.filter((radius, i) => i % 4 === 3 && radius > 0).length };
    };
    return { off: await measure(false), on: await measure(true) };
  });
  console.log(switched);
  assert.equal(switched.off.caps, 0);
  assert.ok(switched.on.caps > 1000 && switched.on.foam > 5 * switched.off.foam, JSON.stringify(switched));
  // Isolated drops on the chute and floor should settle, but still respond to a push.
  const drops = await page.evaluate(async () => {
    const { tank, gpu } = app;
    tank.reset();
    tank.tapOpen = false;
    const { queue } = gpu.device;
    const seeds = new Float32Array([1.45, 1.08, 0.788, 1, 3.9, 1.08, 0.057, 2]);
    queue.writeBuffer(tank.resources.particles, 0, seeds);
    queue.writeBuffer(tank.resources.motions, 0, new Float32Array(24));
    async function positions() {
      const particles = new Float32Array(await readBuffer(tank.resources.particles));
      const points = [];
      for (let i = 0; i < particles.length; i += 4) {
        if (particles[i] > 0) {
          points[particles[i + 3] - 1] = Array.from(particles.slice(i, i + 3));
        }
      }
      return points;
    }
    for (let i = 0; i < 30; i++) {
      tank.step();
    }
    const settled = await positions();
    for (let i = 0; i < 30; i++) {
      tank.step();
    }
    const still = await positions();
    for (const [x, y, z] of still) {
      tank.stir = { position: [x - 3.04, y - 1.08, z - 0.24], velocity: [1, 0, 0], strength: 0.5 };
      for (let i = 0; i < 4; i++) {
        tank.step();
      }
    }
    return { settled, still, moved: await positions() };
  });
  assert.equal(drops.still.length, 2);
  assert.deepEqual(drops.settled, drops.still);
  for (const i of [0, 1]) {
    assert.ok(drops.moved[i][0] > drops.still[i][0] + 0.001);
  }
  const counts = await page.evaluate(async () => {
    const { tank, gpu } = app;
    const { device } = gpu;
    tank.reset();
    tank.upload();
    const resources = { ...tank.resources, params: tank.foamParams };
    const layers = new Float32Array(resources.foamLayers.size / 4);
    const particles = new Float32Array(512 * 8);
    const bits = new Uint32Array(particles.buffer);

    async function trial(speed, spacing = 0.0023, density = 1, root = 24) {
      // 256 isolated pairs, each with two equal caps.
      for (let i = 0; i < 512; i++) {
        const x = 1.2 + Math.floor(i / 32) * 0.04 + (i % 2) * spacing;
        const y = 0.4 + (Math.floor(i / 2) % 16) * 0.04;
        particles.set([x, y, 0.3, 3, i % 2 ? -speed : speed, 0, 0, 0], i * 8);
        bits[i * 8 + 7] = (root << 26) | (i << 2) | 1;
      }
      device.queue.writeBuffer(resources.whitewater, 0, particles);
      device.queue.writeBuffer(resources.foamLayers, 0, layers.fill(density));
      const encoder = device.createCommandEncoder();
      encoder.clearBuffer(resources.pitSpots);
      const pass = encoder.beginComputePass();
      for (const name of ['claimSpots', 'packBubbles', 'mergeBubbles']) {
        gpu.run(pass, tank.kernels[name], resources, [512]);
      }
      pass.end();
      device.queue.submit([encoder.finish()]);
      const result = new Uint32Array(await readBuffer(resources.whitewater));
      let merged = 0;
      for (let i = 7; i < particles.length; i += 16) {
        const a = result[i] >>> 26;
        const b = result[i + 8] >>> 26;
        if (a && b && a <= root && b <= root) {
          continue;
        }
        // Doubling volume multiplies the encoded square root of radius by 2^(1/6).
        if ((a && b) || Math.abs(a + b - root * 2 ** (1 / 6)) >= 1) {
          throw new Error('Invalid merged pair');
        }
        merged++;
      }
      return merged;
    }

    async function growthTrial(growth, root = 34, spacing = 0.005) {
      tank.foam.largeGrowth = growth;
      tank.updateSettings();
      return trial(0.06, spacing, 1, root);
    }

    return {
      still: await trial(0),
      gentle: await trial(0.06),
      fast: await trial(0.24),
      separating: await trial(-0.24),
      apart: await trial(0.24, 0.005),
      thin: await trial(0.24, 0.0023, 0.05),
      disabled: await growthTrial(0),
      normal: await growthTrial(1),
      boosted: await growthTrial(4),
      large: await growthTrial(5, 44, 0.0085),
      largeBoosted: await growthTrial(8, 44, 0.0085),
      largeStill: await trial(0, 0.0085, 1, 44),
      largeThin: await trial(0.06, 0.0085, 0.05, 44),
    };
  });
  console.log(counts);
  assert.equal(counts.still + counts.separating + counts.apart + counts.thin, 0);
  assert.ok(counts.fast > counts.gentle && counts.gentle > 0);
  assert.ok(counts.disabled === 0 && counts.boosted > counts.normal && counts.normal > 0);
  assert.ok(counts.largeBoosted > 2 * counts.large && counts.large > 0);
  assert.equal(counts.largeStill + counts.largeThin, 0);
  // Supply one candidate pair directly to isolate the underwater contact
  // test from the random grid offset. The gas amount is radius cubed.
  const submerged = await page.evaluate(async () => {
    const { tank, gpu } = app;
    const { device } = gpu;
    tank.reset();
    const resources = { ...tank.resources, params: tank.foamParams };
    async function trial(distance, rate) {
      tank.foam.mergeRate = rate;
      tank.updateSettings();
      tank.upload();
      const particles = new Float32Array([3, 1, 0.2, 1, 1, 0, 0, 0, 3 + distance, 1, 0.2, 1, -1, 0, 0, 0]);
      const bits = new Uint32Array(particles.buffer);
      bits[7] = 2;
      bits[15] = 6;
      device.queue.writeBuffer(resources.whitewater, 0, particles);
      device.queue.writeBuffer(resources.airVolume, 0, new Float32Array([1e-9, 1e-9]));
      device.queue.writeBuffer(resources.airPairs, 0, new Uint32Array([0x40000, 0x40001]));
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      gpu.run(pass, tank.kernels.mergeAir, resources, [1]);
      pass.end();
      device.queue.submit([encoder.finish()]);
      const gas = new Float32Array(await readBuffer(resources.airVolume));
      return [Math.round(gas[0] * 1e9), Math.round(gas[1] * 1e9)];
    }
    return [await trial(0.001, 3), await trial(0.005, 3), await trial(0.001, 0)];
  });
  assert.deepEqual(submerged, [
    [2, 0],
    [1, 1],
    [1, 1],
  ]);
  // Use a mobile user agent without an explicit detail override.
  await page.setUserAgent('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Mobile');
  await page.setViewport({ width: 390, height: 810, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.goto(new URL('/', page.url()).href);
  await page.waitForFunction(() => window.app?.ready);
  assert.equal(await page.$eval('#quality-notice', (notice) => notice.hidden), false);
  await page.click('#quality-close');
  assert.equal(await page.$eval('#quality-notice', (notice) => notice.hidden), true);
  await page.click(gear);
  await page.waitForSelector('#panel:not(.lil-closed):not(.lil-transition) .choices button', { visible: true });
  const activeChoices = () =>
    page.$$eval('.choices [aria-pressed="true"]', (buttons) => buttons.map((button) => button.textContent));
  assert.deepEqual(await activeChoices(), ['Basin', 'APIC', 'Lite', '50%']);
  await page.evaluate(() => app.advance(0.1));
  const pausedAt = await page.evaluate(() => app.tank.time);
  const choose = (name) => page.click(`.choices button::-p-text(${name})`);
  for (const percent of [50, 100, 75]) {
    await choose(percent + '%');
    await page.waitForFunction(
      (width) => document.querySelector('canvas').width === width,
      {},
      Math.round((780 * percent) / 100),
    );
    assert.equal(await page.evaluate(() => app.tank.time), pausedAt);
  }
  await choose('FLIP');
  await page.keyboard.press('2');
  await Promise.all([page.waitForNavigation(), choose('Low')]);
  await page.waitForFunction(() => window.app?.ready);
  assert.deepEqual(await activeChoices(), ['Basin', 'FLIP', 'Low', '75%']);
  assert.deepEqual(await page.evaluate(() => [app.tank.quality.dx, app.picture.mode, app.tank.water.solver]), [
    0.019,
    1,
    'flip',
  ]);
  const switchScene = async (name) => {
    await page.click(gear);
    await page.waitForSelector('#panel:not(.lil-closed):not(.lil-transition) .choices button', { visible: true });
    await Promise.all([page.waitForNavigation(), choose(name)]);
    await page.waitForFunction(() => window.app?.ready, { timeout: 90000 });
  };
  // The tap is not in the menu yet. Its address opens it, and keeps the other choices.
  const scenes = () => page.$$eval('.choices:first-of-type button', (buttons) => buttons.map((b) => b.textContent));
  assert.ok(!(await scenes()).includes('Water Tap'));
  assert.equal(await page.$eval('h1', (title) => title.textContent), 'Basin');
  await page.evaluate(() => {
    const url = new URL(location.href);
    url.searchParams.set('scene', 'tap');
    location.replace(url);
  });
  await page.waitForFunction(() => window.app?.ready && app.tank.isTap, { timeout: 90000 });
  assert.equal(await page.$eval('h1', (title) => title.textContent), 'Water Tap');
  assert.deepEqual(await activeChoices(), ['Water Tap', 'FLIP', 'Low', '75%']);
  assert.equal(await page.evaluate(() => app.tank.isTap), true);
  await page.click('#play');
  await page.waitForFunction(() => app.tank.time > 0.1);
  await page.mouse.move(240, 180);
  for (const deltaY of [-240, 240]) {
    // Measure motion along the viewing direction, independent of the picked pivot depth.
    const beforeZoom = await page.evaluate(() => ({ eye: app.view.eye, time: app.tank.time }));
    await page.mouse.wheel({ deltaY });
    await page.waitForFunction(
      (before, sign) =>
        app.camera &&
        app.tank.time > before.time &&
        app.camera.forward.reduce((sum, f, i) => sum + f * (app.camera.eye[i] - before.eye[i]), 0) * sign > 0.001,
      {},
      beforeZoom,
      -Math.sign(deltaY),
    );
  }
  await page.click('#play');
  await page.evaluate(installHelpers);
  const cycle = await page.evaluate(async () => {
    app.tank.reset();
    const read = async () => {
      const data = await readBuffer(app.tank.resources.whitewater);
      return { floats: new Float32Array(data), bits: new Uint32Array(data) };
    };
    app.advance(0.45);
    const a = await read();
    app.advance(0.2);
    const b = await read();
    let up = 0,
      down = 0,
      surfaced = 0;
    for (let i = 0; i < a.bits.length; i += 8) {
      if (a.floats[i + 3] <= 0 || (a.bits[i + 7] & 3) !== 2) {
        continue;
      }
      if (a.floats[i + 6] > 0.03) {
        up++;
      }
      if (a.floats[i + 6] < -0.03) {
        down++;
      }
      if (b.floats[i + 3] > 0 && (b.bits[i + 7] & 3) === 1 && ((a.bits[i + 7] ^ b.bits[i + 7]) & 0x3fffffc) === 0) {
        surfaced++;
      }
    }
    return { up, down, surfaced };
  });
  assert.ok(cycle.up && cycle.down && cycle.surfaced, JSON.stringify(cycle));
  // Air enters as tiny bubbles. With mergers under water some grow well beyond the largest of those.
  const grown = await page.evaluate(async () => {
    const { tank } = app;
    const measure = async (rate) => {
      tank.foam.mergeRate = rate;
      tank.updateSettings();
      tank.reset();
      app.advance(1.5);
      const gas = new Float32Array(await readBuffer(tank.resources.airVolume));
      const radii = Array.from(
        gas.filter((volume) => volume > 0),
        Math.cbrt,
      ).toSorted((a, b) => a - b);
      return { count: radii.length, median: radii[radii.length >> 1], largest: radii.at(-1) };
    };
    const rate = tank.foam.mergeRate;
    const apart = await measure(0);
    return { apart, merging: await measure(rate) };
  });
  console.log(grown);
  assert.ok(grown.apart.count > 100 && grown.apart.largest < 0.0031, JSON.stringify(grown));
  assert.ok(grown.merging.largest > 2 * grown.apart.largest, JSON.stringify(grown));
  assert.ok(grown.merging.median < 0.003, JSON.stringify(grown));

  // Without the surface current, caps stay at the jet. With it, they form a raft on the open side.
  const rafts = await page.evaluate(async () => {
    const { tank } = app;
    const measure = async (drift) => {
      tank.jet.drift = drift;
      tank.reset();
      app.advance(3);
      const floats = new Float32Array(await readBuffer(tank.resources.whitewater));
      const bits = new Uint32Array(floats.buffer);
      let ahead = 0;
      let behind = 0;
      for (let i = 0; i < bits.length; i += 8) {
        if (floats[i + 3] > 0 && (bits[i + 7] & 3) === 1 && bits[i + 7] >>> 26) {
          // Along the line from the outlet to the middle of the basin, in metres.
          const along = ((floats[i] - 3.13) * -0.1137 + (floats[i + 1] - 1.18) * -0.1) / Math.hypot(0.1137, 0.1);
          ahead += along > 0.19;
          behind += along < -0.19;
        }
      }
      return { ahead, behind };
    };
    return { still: await measure(0), drifting: await measure(1) };
  });
  console.log(rafts);
  assert.ok(rafts.drifting.ahead > 20 && rafts.drifting.ahead > 5 * rafts.still.ahead, JSON.stringify(rafts));
  assert.ok(rafts.drifting.behind < 0.2 * rafts.drifting.ahead, JSON.stringify(rafts));
  await page.waitForFunction(() => document.getElementById('n-foam').textContent !== '0');
  await switchScene('Basin');
  assert.deepEqual(await page.evaluate(() => [app.tank.isTap, app.tank.foam.surfaceLife, app.tank.water.waterColor]), [
    false,
    1,
    [1, 1, 1],
  ]);
  assert.equal(await page.$('#foam-help-aeration'), null);
  assert.deepEqual(session.errors, []);
} finally {
  await session.close();
}
