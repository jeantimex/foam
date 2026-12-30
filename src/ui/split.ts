const SPLIT_LEAN = Math.tan((17 * Math.PI) / 180);

/**
 * Lean of the split line (horizontal per vertical): to the right on the left half, to the left on the right half. It
 * swings through upright in the middle, and straightens near the sides so either view can fill the screen.
 */
export function splitSlope(split: number, aspect: number): number {
  const most = 2 * aspect * Math.min(split, 1 - split);
  const lean = SPLIT_LEAN * Math.sin(2 * Math.PI * split);
  return Math.max(-most, Math.min(most, lean));
}

export function connectSplit(divider: HTMLElement, renderer: { split: number }, redraw?: () => void): void {
  /** Keep the handle aligned with the comparison boundary in the shader. */
  const setSplit = (fraction: number) => {
    renderer.split = Math.min(Math.max(fraction, 0), 1);
    redraw?.();
    divider.style.left = `${renderer.split * 100}%`;
    divider.style.setProperty('--lean', `${Math.atan(splitSlope(renderer.split, innerWidth / innerHeight))}rad`);
    divider.setAttribute('aria-valuenow', String(Math.round(renderer.split * 100)));
  };

  /** Distance in pixels from the divider to where it was grabbed, or null while nobody holds it. */
  let grabOffset: number | null = null;
  divider.onpointerdown = (event) => {
    if (event.button !== 0 || !event.isPrimary) {
      return;
    }
    divider.setPointerCapture(event.pointerId);
    grabOffset = event.clientX - renderer.split * innerWidth;
    divider.classList.add('dragging');
  };
  divider.onpointermove = (event) => {
    if (grabOffset !== null && divider.hasPointerCapture(event.pointerId)) {
      setSplit((event.clientX - grabOffset) / innerWidth);
    }
  };
  divider.onlostpointercapture =
    divider.onpointerup =
    divider.onpointercancel =
      () => {
        grabOffset = null;
        divider.classList.remove('dragging');
      };
  divider.ondblclick = () => setSplit(0.5);
  divider.onkeydown = (event) => {
    const targets: Record<string, number> = {
      ArrowLeft: renderer.split - 0.02,
      ArrowRight: renderer.split + 0.02,
      Home: 0,
      End: 1,
    };
    const fraction = targets[event.key];
    if (fraction !== undefined) {
      event.preventDefault();
      setSplit(fraction);
    }
  };
  addEventListener('resize', () => setSplit(renderer.split)); // the lean depends on the shape of the window
  setSplit(renderer.split);
}
