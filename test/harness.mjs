import { existsSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
import { build, preview } from 'vite';

const chromePath = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));

export function installHelpers() {
  app.setPaused(true);
  const { device } = app.gpu;
  const queue = device.queue;
  window.readBuffer = async (buffer) => {
    const readback = device.createBuffer({
      size: buffer.size,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(buffer, 0, readback, 0, buffer.size);
    queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const copy = readback.getMappedRange().slice(0);
    readback.destroy();
    return copy;
  };
}

export async function start(path = '/?detail=lite') {
  const config = { mode: 'check', logLevel: 'error' };
  await build(config);
  const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
  let browser;
  const close = async () => {
    try {
      await browser?.close();
    } finally {
      await server.close();
    }
  };
  try {
    const errors = [];
    browser = await puppeteer.launch({
      executablePath: chromePath,
      headless: true,
      protocolTimeout: 300_000,
      args: [
        '--enable-unsafe-webgpu',
        '--ignore-gpu-blocklist',
        '--disable-frame-rate-limit',
        '--disable-gpu-vsync',
        '--force-color-profile=srgb',
      ],
    });

    const page = await browser.newPage();
    let fail;
    const failed = new Promise((_, reject) => (fail = reject));
    failed.catch(() => {}); // only of interest while the page starts
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(`foam: ${message.text().slice(0, 300)}`);
        fail();
      }
    });
    page.on('pageerror', (error) => errors.push(`foam: ${error}`));
    await page.setViewport({ width: 640, height: 360 });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}${path}`);
    const ready = page.waitForFunction(() => window.app?.ready || document.body.classList.contains('failed'), {
      timeout: 90_000,
    });
    ready.catch(() => {});
    await Promise.race([ready, failed]).catch(() => {
      throw new Error(`foam did not start. ${errors.join('\n')}`);
    });
    if (!(await page.evaluate(() => window.app?.ready))) {
      throw new Error(await page.evaluate(() => document.body.innerText));
    }
    await page.evaluate(installHelpers);
    return { page, errors, close };
  } catch (error) {
    await close();
    throw error;
  }
}
