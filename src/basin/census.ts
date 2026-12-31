import type { Tank } from './tank';

const full = new Intl.NumberFormat('en-US');
const short = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });

/** Write the numbers into the page: `n-water` and so on, and their sum. */
export function showCounts(counts: Record<string, number>): void {
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  document.getElementById('total')!.textContent = full.format(total);
  for (const [name, n] of Object.entries(counts)) {
    document.getElementById(`n-${name}`)!.textContent = short.format(n);
  }
}

/** Read a few bytes back from the GPU now and then, including those of the last frame before a pause. */
export function sampler(
  device: GPUDevice,
  size: number,
  copy: (encoder: GPUCommandEncoder, readback: GPUBuffer) => void,
  show: (data: ArrayBuffer) => void,
): () => void {
  const readback = device.createBuffer({
    label: 'Particle counts',
    size,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  let pending = false;
  let dirty = false;

  async function sample() {
    dirty = false;
    const encoder = device.createCommandEncoder();
    copy(encoder, readback);
    device.queue.submit([encoder.finish()]);
    try {
      await readback.mapAsync(GPUMapMode.READ);
      show(readback.getMappedRange());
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

/** Sample the latest completed draw counts. */
export function particleCounter(device: GPUDevice, tank: Tank) {
  const copy = (encoder: GPUCommandEncoder, readback: GPUBuffer) => {
    const args = tank.resources.drawArgs as GPUBuffer;
    encoder.copyBufferToBuffer(tank.resources.freeSlots as GPUBuffer, 0, readback, 0, 4);
    // compact.wgsl counts foam (including submerged bubbles) and spray in draws 1 and 2.
    encoder.copyBufferToBuffer(args, 16 + 4, readback, 4, 4);
    encoder.copyBufferToBuffer(args, 32 + 4, readback, 8, 4);
  };
  return sampler(device, 12, copy, (data) => {
    const [free, foam, spray] = new Uint32Array(data);
    showCounts({ water: tank.maxParticles - free!, foam: foam!, spray: spray! });
  });
}
