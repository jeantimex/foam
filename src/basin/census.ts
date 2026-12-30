import type { Tank } from './tank';

/** Sample the latest completed draw counts, including the last frame before a pause. */
export function particleCounter(device: GPUDevice, tank: Tank) {
  const full = new Intl.NumberFormat('en-US');
  const short = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
  const readback = device.createBuffer({
    label: 'Particle counts',
    size: 12,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  let pending = false;
  let dirty = false;

  async function sample() {
    dirty = false;
    const encoder = device.createCommandEncoder();
    const args = tank.resources.drawArgs as GPUBuffer;
    encoder.copyBufferToBuffer(tank.resources.freeSlots as GPUBuffer, 0, readback, 0, 4);
    // compact.wgsl counts foam (including submerged bubbles) and spray in draws 1 and 2.
    encoder.copyBufferToBuffer(args, 16 + 4, readback, 4, 4);
    encoder.copyBufferToBuffer(args, 32 + 4, readback, 8, 4);
    device.queue.submit([encoder.finish()]);
    try {
      await readback.mapAsync(GPUMapMode.READ);
      const words = new Uint32Array(readback.getMappedRange());
      const water = tank.maxParticles - words[0]!;
      const foam = words[1]!;
      const spray = words[2]!;
      document.getElementById('total')!.textContent = full.format(water + foam + spray);
      document.getElementById('n-water')!.textContent = short.format(water);
      document.getElementById('n-foam')!.textContent = short.format(foam);
      document.getElementById('n-spray')!.textContent = short.format(spray);
    } catch (error) {
      console.warn('Unable to read particle counts', error);
    } finally {
      readback.unmap();
      pending = false;
      if (dirty) {
        schedule();
      }
    }
  }

  function schedule() {
    dirty = true;
    if (!pending) {
      pending = true;
      window.setTimeout(sample, 150);
    }
  }
  return schedule;
}
