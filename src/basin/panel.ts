import { levels, type Detail } from '../ui/quality';
import GUI, { type Controller } from 'lil-gui';
import type { Tank, TransferMethod } from './tank';

/** Every setting of the demo. All scenes have the same ones, each with its own values. */
export type Settings = Pick<Tank, 'stream' | 'water' | 'foam'> & { look: { light: number; dispersion: number } };
type Key = { [Group in keyof Settings]: keyof Settings[Group] }[keyof Settings];
/** Settings that do nothing in a scene, and why. The panel shows them greyed out. */
export type Missing = Partial<Record<Key, string>>;

interface Scene {
  name: 'basin' | 'tap' | 'glass';
  settings: { [Group in keyof Settings]: Partial<Settings[Group]> };
  missing: Missing;
  views: readonly string[];
  /** Extra settings of the tap. */
  jet?: Tank['jet'];
}

interface QualityControls {
  setScene(name: string): void;
  detail: Detail;
  supported?: Detail[];
  resolutions: number[];
  resolution: number;
  setResolution(percent: number): void;
  setDetail(name: Detail): void;
  setSolver(method: TransferMethod): void;
}

export function detailButtons(
  gui: GUI,
  quality: Pick<QualityControls, 'detail' | 'setDetail' | 'supported'>,
  help: string,
) {
  choices(
    gui.$children,
    'Detail',
    levels,
    quality.detail,
    (name) => name[0]!.toUpperCase() + name.slice(1),
    help + ' Changing detail reloads the demo.',
    quality.setDetail,
    quality.supported,
  );
}

export function choices<T extends string | number>(
  parent: HTMLElement,
  title: string,
  options: readonly T[],
  selected: T,
  label: (option: T) => string,
  help: string,
  change: (option: T) => void,
  supported: readonly T[] = options,
) {
  const field = document.createElement('fieldset');
  field.className = 'choices';
  const legend = document.createElement('legend');
  legend.textContent = title;
  const row = document.createElement('div');
  const tip = document.createElement('p');
  tip.textContent = help;
  field.append(legend, row, tip);
  parent.append(field);
  for (const option of options) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label(option);
    button.setAttribute('aria-pressed', String(option === selected));
    button.disabled = !supported.includes(option);
    if (button.disabled) {
      button.title = 'Exceeds the storage buffer limit of this GPU';
    }
    button.onclick = () => {
      if (button.getAttribute('aria-pressed') === 'true') {
        return;
      }
      for (const item of row.children) {
        item.setAttribute('aria-pressed', String(item === button));
      }
      change(option);
    };
    row.append(button);
  }
}

/** A row of pictures to choose a view from. Returns a function that chooses one. */
export function viewButtons(parent: HTMLElement, names: readonly string[], change: (index: number) => void) {
  const views = document.createElement('div');
  views.className = 'basin-views';
  views.style.setProperty('--views', String(names.length));
  views.setAttribute('role', 'group');
  views.setAttribute('aria-label', 'View');
  parent.append(views);
  const buttons = names.map((name, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.title = `${name} (${index + 1})`;
    button.style.setProperty('--i', String(index));
    button.addEventListener('click', () => select(index));
    views.append(button);
    return button;
  });
  const select = (index: number) => {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    change(index);
  };
  return select;
}

const descriptions: Record<Key | keyof Tank['jet'] | 'reset', string> = {
  pace: 'Simulated seconds per second. Glass is ten times life size, so 1 already looks about three times slower than life.',
  holds: 'On, bubbles hold together at the surface and pile up as foam. Off, they burst there, as in clean water.',
  flow: 'Cross-section of the stream. A thicker one fills the vessel sooner and splashes more.',
  fill: 'How much water flows before the stream stops by itself. 1 is the usual amount.',
  birthSize: 'Size of bubbles when they appear. Applies to those born from now on.',
  light: 'Brightness of the room and the sun.',
  dispersion: 'How far glass and water bend colours apart. 1 is a little more than in life.',
  speed: 'Exit speed in metres per second. A faster jet hits harder and fills the basin sooner.',
  radius: 'Radius of the jet at the nozzle in metres. A wider jet delivers more water.',
  aeration: 'Air carried by the jet. Try 0 for a clear stream or 1 for a cloudy stream with a dense bubble cluster.',
  size: 'Radius scale of the air parcels entering the pool. Mergers add their volumes.',
  circulation: 'Strength of the return current around the jet. At zero, the simulated water still carries bubbles.',
  drift: 'Surface current that draws bubbles into a raft on the open side of the basin. Zero keeps a round cluster.',
  burst: 'Higher rates make clear caps pop sooner. Their fine foam carriers can survive.',
  particleSize:
    'Particles view only. Shrink blue water dots to see mint foam and pale bubbles. Zero hides the water dots.',
  waterColor: 'Tints deeper water more strongly than shallow drops. White leaves clear water untinted.',
  transparency: 'Lower this to obscure the bottom. At 1, only the tint and trapped bubbles affect clarity.',
  reflections: 'Scales surface reflections. Lower it to see through glare on the water.',
  solver: 'PIC damps motion. APIC preserves swirls. FLIP keeps more momentum and fine ripples. Switch during playback.',
  apic: 'APIC only. Lower this to soften small swirls. Zero gives PIC motion.',
  flipDamping: 'FLIP only. Mixes in more PIC each second to reduce noise and calm ripples.',
  pressureSteps: 'More iterations keep water volume steadier but cost more GPU time per step.',
  wallDrag: 'Slows fast water as it runs along steel or glass.',
  filmDrag: 'Slows thin sheets of water on steel or glass as the stream drains away.',
  coverage: '0 hides foam and bubbles, 1 is the original look, 2 adds coverage. Works while paused.',
  filmColor: 'Tints the thin layer of foam between bubbles. White keeps the natural lighting.',
  filmBrightness: 'Brightens or darkens the foam layer without changing its opacity.',
  opacity: 'Lower this to see more water through the foam and bubble caps.',
  shadow: 'Darkens the water beneath nearby foam. Set to zero to remove the shadow.',
  color: 'Tints the bubble caps and fine rims. Use Film color for the layer between them.',
  backing: 'Adds a denser cushion of fine foam around each bubble, especially large ones.',
  capHeight: 'Sets dome height as a fraction of bubble diameter. At 0.28 it rises 28% as high as it is wide.',
  upperLight: 'Brightens the reflected arc along the top of large bubbles.',
  arcWidth: 'Widens the bright arc at the top of each large bubble.',
  lowerLight: 'Brightens the lower rim where a large bubble meets the foam.',
  detail: 'Raises the contrast of tiny bubbles. Lower it for a smoother film.',
  airRate: 'Scales all new foam from moving water. Zero stops new air from entering the water.',
  impactThreshold: 'Raise this to require a harder collision before a stream or stirred wave makes foam.',
  tumbleRate: 'Scales foam from fast, swirling water even when there is no direct impact.',
  seedDensity: 'Minimum local foam layers needed for a new cap. Raise it to keep thin edges finer.',
  surfaceLife: 'At 2×, bubbles use up their remaining life half as fast on the surface.',
  bubbleLife: 'At 2×, submerged bubbles age half as fast while rising through the water.',
  bubbleRise: 'Higher values bring trapped bubbles to the surface faster.',
  spread: 'Strengthens small swirls that spread and stretch the edges of foam patches.',
  stirRadiusCm: 'Sets how wide a patch of water you move with a right-button drag, in centimetres.',
  stirFoam: 'Adds foam where stirred water slows and tumbles. Zero keeps only natural wave foam.',
  birthRate: 'Controls how readily new bubbles appear in dense foam during playback.',
  mergeRate: 'Higher values promote merging both on the way up and at the surface.',
  largeGrowth: 'Helps larger bubbles merge in dense foam. Try 5–8 during playback. The original setting was 2.1.',
  wallSpacing: 'Sets the target gap between bubble rims in millimetres. Lower it to pack them closer.',
  reset: 'Restore the initial water, solver and foam settings without restarting the simulation.',
};

/** An empty panel behind the gear. */
export function createPanel(): GUI {
  const gui = new GUI({ title: 'WebGPU Foam', width: 300 });
  gui.domElement.id = 'panel';
  gui.$title.setAttribute('aria-label', 'WebGPU Foam settings');
  gui.$title.title = 'WebGPU Foam settings';
  gui.$title.innerHTML = `
    <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" stroke-width="1.7"
      stroke-linejoin="round" aria-hidden="true">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" />
    </svg>
    <span>WebGPU Foam</span>`;
  return gui;
}

/** The page of each scene. */
export const SCENE_PAGES: Record<string, string> = { basin: './', glass: './glass.html', bubble: './bubble.html' };

/** Buttons to go to another scene. */
export function sceneButtons(gui: GUI, scene: string, setScene: (name: string) => void): void {
  choices(
    gui.$children,
    'Scene',
    // The tap is not ready yet: only ?scene=tap opens it.
    scene === 'tap' ? ['basin', 'tap', 'glass', 'bubble'] : ['basin', 'glass', 'bubble'],
    scene,
    (name) => ({ basin: 'Basin', tap: 'Water Tap', glass: 'Glass', bubble: 'Bubble' })[name]!,
    'Switching scenes restarts the simulation.',
    setScene,
  );
}

/** Buttons for the sharpness of the picture. */
export function resolutionButtons(
  gui: GUI,
  { resolutions, resolution, setResolution }: Pick<QualityControls, 'resolutions' | 'resolution' | 'setResolution'>,
): void {
  choices(
    gui.$children,
    'Resolution',
    resolutions,
    resolution,
    (value) => value + '%',
    'Sharpness of the picture. Lower it if playback is slow. The simulation stays the same.',
    setResolution,
  );
}

/** Put a line of help below every setting. */
export function explain(gui: GUI, help: (property: string) => string): void {
  for (const controller of gui.controllersRecursive()) {
    const line = document.createElement('div');
    line.className = 'foam-help';
    line.id = `foam-help-${controller.property}`;
    line.textContent = help(controller.property);
    controller.domElement.after(line);
    for (const input of controller.domElement.querySelectorAll('input, button, select')) {
      input.setAttribute('aria-describedby', line.id);
    }
  }
}

/** Shading can be compared on a paused frame. Growth needs moving water. Returns a function that chooses a view. */
export function scenePanel(
  { name: scene, settings, missing, views, jet }: Scene,
  update: () => void,
  onView: (index: number) => void,
  quality: QualityControls,
) {
  const gui = createPanel();
  /** Add a setting, or a greyed out line if this scene has no use for it. */
  const add = <Group extends keyof Settings>(
    parent: GUI,
    group: Group,
    key: keyof Settings[Group] & Key,
    name: string,
    ...range: [number, number, number] | []
  ): Controller => {
    if (missing[key]) {
      return parent
        .add({ [key]: '–' }, key)
        .name(name)
        .disable();
    }
    const values = settings[group] as Record<string, number>;
    const isPlain = range.length > 0 || typeof values[key] === 'boolean';
    return (isPlain ? parent.add(values, key, ...range) : parent.addColor(values, key)).name(name);
  };

  sceneButtons(gui, scene, quality.setScene);
  if (jet) {
    const faucet = gui.addFolder('Water Tap');
    faucet.add(jet, 'speed', 0.6, 2.6, 0.05).name('Jet speed (m/s)');
    faucet.add(jet, 'radius', 0.026, 0.046, 0.001).name('Jet radius (m)');
    faucet.add(jet, 'aeration', 0, 1, 0.01).name('Aeration');
    faucet.add(jet, 'circulation', 0, 2, 0.05).name('Recirculation');
    faucet.add(jet, 'drift', 0, 2, 0.05).name('Raft drift');
    faucet.add(jet, 'size', 0.5, 2, 0.05).name('Bubble size');
    faucet.add(jet, 'burst', 0, 3, 0.05).name('Burst rate');
  }
  const selectView = viewButtons(gui.$children, views, (index) => {
    size.domElement.toggleAttribute('hidden', index !== 2);
    onView(index);
  });
  const size = add(gui, 'water', 'particleSize', 'Water particle size', 0, 1.5, 0.01);
  choices(
    gui.$children,
    'Solver',
    ['pic', 'apic', 'flip'] as const,
    settings.water.solver!,
    (s) => s.toUpperCase(),
    descriptions.solver,
    (method) => {
      settings.water.solver = method;
      syncSolver();
      quality.setSolver(method);
      update();
    },
  );
  detailButtons(gui, quality, 'Higher detail adds particles and uses more GPU memory.');
  resolutionButtons(gui, quality);

  add(gui, 'foam', 'holds', 'Foam');

  const stream = gui.addFolder('Stream');
  add(stream, 'stream', 'pace', 'Speed (×)', 0.1, 1.5, 0.05);
  add(stream, 'stream', 'flow', 'Stream (×)', 0.3, 1.6, 0.05);
  add(stream, 'stream', 'fill', 'Fill level (×)', 0.4, 1.12, 0.01);

  const liquid = gui.addFolder('Water').close();
  add(liquid, 'water', 'waterColor', 'Water color');
  add(liquid, 'water', 'transparency', 'Transparency', 0, 1, 0.01);
  add(liquid, 'water', 'reflections', 'Reflections', 0, 2, 0.01);
  const affine = add(liquid, 'water', 'apic', 'APIC strength', 0, 1, 0.01);
  const damping = add(liquid, 'water', 'flipDamping', 'FLIP damping', 0, 60, 1);
  const syncSolver = () => {
    affine.enable(settings.water.solver === 'apic');
    damping.enable(settings.water.solver === 'flip');
  };
  syncSolver();
  add(liquid, 'water', 'pressureSteps', 'Pressure iterations', 10, 60, 1);
  add(liquid, 'water', 'wallDrag', 'Wall drag', 0, 8, 0.1);
  add(liquid, 'water', 'filmDrag', 'Water film drag', 0, 30, 0.5);

  const light = gui.addFolder('Light').close();
  add(light, 'look', 'light', 'Light', 0.2, 2, 0.05);
  add(light, 'look', 'dispersion', 'Dispersion', 0, 4, 0.1);

  const look = gui.addFolder('Foam appearance').close();
  add(look, 'foam', 'coverage', 'Foam & bubbles', 0, 2, 0.01);
  add(look, 'foam', 'filmColor', 'Film color');
  add(look, 'foam', 'filmBrightness', 'Film brightness', 0, 2, 0.01);
  add(look, 'foam', 'opacity', 'Film opacity', 0, 1.3, 0.01);
  add(look, 'foam', 'shadow', 'Foam shadow', 0, 1, 0.01);
  add(look, 'foam', 'color', 'Bubble color');
  add(look, 'foam', 'backing', 'Foam around bubbles', 0, 2, 0.01);
  add(look, 'foam', 'capHeight', 'Large bubble height', 0.12, 0.4, 0.01);
  add(look, 'foam', 'upperLight', 'Upper highlight', 0, 2, 0.01);
  add(look, 'foam', 'arcWidth', 'Highlight width', 0.3, 2, 0.01);
  add(look, 'foam', 'lowerLight', 'Lower rim', 0, 1, 0.01);
  add(look, 'foam', 'detail', 'Fine bubbles', 0, 1.5, 0.01);

  const formation = gui.addFolder('Foam formation');
  add(formation, 'foam', 'airRate', 'Air entrainment', 0, 3, 0.05);
  add(formation, 'foam', 'birthSize', 'Bubble size (×)', 0.5, 2, 0.05);
  add(formation, 'foam', 'impactThreshold', 'Impact threshold', 0.25, 3, 0.05);
  add(formation, 'foam', 'tumbleRate', 'Turbulence foam', 0, 5, 0.05);
  add(formation, 'foam', 'stirRadiusCm', 'Stir radius (cm)', 2, 15, 0.5);
  add(formation, 'foam', 'stirFoam', 'Stir foam', 0, 3, 0.05);

  const life = gui.addFolder('Lifetime and motion').close();
  add(life, 'foam', 'surfaceLife', 'Surface life (×)', 0.05, 4, 0.05);
  add(life, 'foam', 'bubbleLife', 'Underwater life (×)', 0.05, 4, 0.05);
  add(life, 'foam', 'bubbleRise', 'Rise speed (×)', 0, 3, 0.05);
  add(life, 'foam', 'spread', 'Foam spread', 0, 3, 0.05);

  const growth = gui.addFolder('Bubble growth').close();
  add(growth, 'foam', 'seedDensity', 'Min. foam density', 0.05, 1.5, 0.01);
  add(growth, 'foam', 'birthRate', 'New bubbles', 0, 3, 0.05);
  add(growth, 'foam', 'mergeRate', 'Merge rate', 0, 10, 0.05);
  add(growth, 'foam', 'largeGrowth', 'Large bubble growth', 0, 10, 0.05);
  add(growth, 'foam', 'wallSpacing', 'Gap (mm)', 0.2, 1.5, 0.01);
  gui.onChange(update);
  gui.add({ reset: () => gui.reset() }, 'reset').name('Reset settings');
  explain(gui, (property) => missing[property as Key] ?? descriptions[property as keyof typeof descriptions]);
  gui.close();
  return selectView;
}
