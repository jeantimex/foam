/*
 * The settings of the bubbles, in the same panel as those of the other scenes.
 */

import { createPanel, detailButtons, explain, resolutionButtons, sceneButtons, viewButtons } from '../basin/panel';
import type { World } from './sim/world';

const descriptions: Record<string, string> = {
  tension: 'How hard the film pulls itself tight. Higher values make bubbles wobble faster.',
  damping: 'How quickly wobbling dies down. At 0 it lasts very long.',
  autoMerge: 'On, the wall between two joined bubbles bursts by itself after a moment, and they become one.',
  light: 'Brightness of the room and the sun.',
  colors: 'Strength of the colours that the thin film gives to reflections. 1 is as in life.',
  breakWall: 'Burst the wall between two joined bubbles now.',
  pop: 'Burst the smallest of the large bubbles. Or double-click any bubble.',
  reset: 'Restore the initial settings without restarting the simulation.',
};

interface Options {
  world: World;
  look: { light: number; colors: number };
  views: readonly string[];
  resolutions: number[];
  resolution: number;
  setDetail(name: World['detail']): void;
  setResolution(percent: number): void;
  setScene(name: string): void;
  /** A setting changed. */
  update(): void;
  /** A button made something happen in the scene. */
  touch(): void;
}

/** Returns a function that chooses a view. */
export function bubblePanel(options: Options, onView: (index: number) => void): (index: number) => void {
  const { world, look } = options;
  const gui = createPanel();
  sceneButtons(gui, 'bubble', options.setScene);
  const selectView = viewButtons(gui.$children, options.views, onView);
  detailButtons(
    gui,
    { detail: world.detail, setDetail: options.setDetail },
    'Higher detail uses more triangles for bubbles and finer ripples.',
  );
  resolutionButtons(gui, options);

  const bubbles = gui.addFolder('Bubbles');
  bubbles.add(world.params, 'tension', 1, 14, 0.1).name('Surface tension');
  bubbles.add(world.params, 'damping', 0, 4, 0.05).name('Damping');
  bubbles.add(world, 'autoMerge').name('Merge by itself');
  const act = (action: () => void) => () => {
    action();
    options.touch();
  };
  bubbles.add({ breakWall: act(() => world.breakWalls()) }, 'breakWall').name('Break wall');
  bubbles.add({ pop: act(() => world.popNext()) }, 'pop').name('Pop a bubble');

  const light = gui.addFolder('Light');
  light.add(look, 'light', 0.2, 2, 0.05).name('Light');
  light.add(look, 'colors', 0, 1, 0.05).name('Film colors');

  gui.onChange(options.update);
  gui.add({ reset: () => gui.reset() }, 'reset').name('Reset settings');
  explain(gui, (property) => descriptions[property]);
  gui.close();
  return selectView;
}
