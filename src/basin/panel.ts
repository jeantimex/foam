import GUI from 'lil-gui';
import { MODES } from '../ui/views';
import { TANK_QUALITY, type Tank, type TankQualityName, type TransferMethod } from './tank';

interface QualityControls {
  setScene(name: string): void;
  detail: TankQualityName;
  supported: TankQualityName[];
  resolutions: number[];
  resolution: number;
  setResolution(percent: number): void;
  setDetail(name: TankQualityName): void;
  setSolver(method: TransferMethod): void;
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

const descriptions: Record<keyof Tank['foam'] | keyof Tank['water'] | keyof Tank['jet'] | 'reset', string> = {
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
  wallDrag: 'Slows fast water as it runs along the steel chute and walls.',
  filmDrag: 'Slows thin sheets of water on steel as the stream drains away.',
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

/** Shading can be compared on a paused frame. Growth needs moving water. */
export function basinPanel(
  { water, foam, isTap, jet }: Tank,
  update: () => void,
  onView: (index: number) => void,
  quality: QualityControls,
) {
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
  choices(
    gui.$children,
    'Scene',
    // The tap is not ready yet: only ?scene=tap opens it.
    isTap ? ['basin', 'tap', 'glass'] : ['basin', 'glass'],
    isTap ? 'tap' : 'basin',
    (name) => ({ basin: 'Basin', tap: 'Water Tap', glass: 'Glass' })[name]!,
    'Switching scenes restarts the simulation.',
    quality.setScene,
  );
  if (isTap) {
    const faucet = gui.addFolder('Water Tap');
    faucet.add(jet, 'speed', 0.6, 2.6, 0.05).name('Jet speed (m/s)');
    faucet.add(jet, 'radius', 0.026, 0.046, 0.001).name('Jet radius (m)');
    faucet.add(jet, 'aeration', 0, 1, 0.01).name('Aeration');
    faucet.add(jet, 'circulation', 0, 2, 0.05).name('Recirculation');
    faucet.add(jet, 'drift', 0, 2, 0.05).name('Raft drift');
    faucet.add(jet, 'size', 0.5, 2, 0.05).name('Bubble size');
    faucet.add(jet, 'burst', 0, 3, 0.05).name('Burst rate');
  }
  const views = document.createElement('div');
  views.className = 'basin-views';
  views.setAttribute('role', 'group');
  views.setAttribute('aria-label', 'View');
  gui.$children.append(views);
  const buttons = MODES.map((name, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.title = `${name} (${index + 1})`;
    button.style.setProperty('--i', String(index));
    button.addEventListener('click', () => selectView(index));
    views.append(button);
    return button;
  });
  function selectView(index: number) {
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    size.domElement.toggleAttribute('hidden', index !== 2);
    onView(index);
  }
  const size = gui.add(water, 'particleSize', 0, 1.5, 0.01).name('Water particle size');
  choices(
    gui.$children,
    'Solver',
    ['pic', 'apic', 'flip'] as const,
    water.solver,
    (s) => s.toUpperCase(),
    descriptions.solver,
    (method) => {
      water.solver = method;
      syncSolver();
      quality.setSolver(method);
      update();
    },
  );
  choices(
    gui.$children,
    'Detail',
    Object.keys(TANK_QUALITY) as TankQualityName[],
    quality.detail,
    (name) => name[0]!.toUpperCase() + name.slice(1),
    'Higher detail adds particles and uses more GPU memory. Changing detail reloads the demo.',
    quality.setDetail,
    quality.supported,
  );
  choices(
    gui.$children,
    'Resolution',
    quality.resolutions,
    quality.resolution,
    (value) => (value ? value + '%' : 'Auto'),
    'Auto adjusts sharpness for smoother playback. Fixed sizes keep the same simulation.',
    quality.setResolution,
  );
  const liquid = gui.addFolder('Water').close();
  liquid.addColor(water, 'waterColor').name('Water color');
  liquid.add(water, 'transparency', 0, 1, 0.01).name('Transparency');
  liquid.add(water, 'reflections', 0, 2, 0.01).name('Reflections');
  const affine = liquid.add(water, 'apic', 0, 1, 0.01).name('APIC strength');
  const damping = liquid.add(water, 'flipDamping', 0, 60, 1).name('FLIP damping');
  const syncSolver = () => {
    affine.enable(water.solver === 'apic');
    damping.enable(water.solver === 'flip');
  };
  syncSolver();
  liquid.add(water, 'pressureSteps', 10, 60, 1).name('Pressure iterations');
  liquid.add(water, 'wallDrag', 0, 8, 0.1).name('Wall drag');
  liquid.add(water, 'filmDrag', 0, 30, 0.5).name('Water film drag');

  const look = gui.addFolder('Foam appearance');
  look.add(foam, 'coverage', 0, 2, 0.01).name('Foam & bubbles');
  look.addColor(foam, 'filmColor').name('Film color');
  look.add(foam, 'filmBrightness', 0, 2, 0.01).name('Film brightness');
  look.add(foam, 'opacity', 0, 1.3, 0.01).name('Film opacity');
  look.add(foam, 'shadow', 0, 1, 0.01).name('Foam shadow');
  look.addColor(foam, 'color').name('Bubble color');
  look.add(foam, 'backing', 0, 2, 0.01).name('Foam around bubbles');
  look.add(foam, 'capHeight', 0.12, 0.4, 0.01).name('Large bubble height');
  look.add(foam, 'upperLight', 0, 2, 0.01).name('Upper highlight');
  look.add(foam, 'arcWidth', 0.3, 2, 0.01).name('Highlight width');
  look.add(foam, 'lowerLight', 0, 1, 0.01).name('Lower rim');
  look.add(foam, 'detail', 0, 1.5, 0.01).name('Fine bubbles');

  const formation = gui.addFolder('Foam formation').close();
  formation.add(foam, 'airRate', 0, 3, 0.05).name('Air entrainment');
  formation.add(foam, 'impactThreshold', 0.25, 3, 0.05).name('Impact threshold');
  formation.add(foam, 'tumbleRate', 0, 5, 0.05).name('Turbulence foam');
  formation.add(foam, 'stirRadiusCm', 2, 15, 0.5).name('Stir radius (cm)');
  formation.add(foam, 'stirFoam', 0, 3, 0.05).name('Stir foam');

  const life = gui.addFolder('Lifetime and motion').close();
  life.add(foam, 'surfaceLife', 0.05, 4, 0.05).name('Surface life (×)');
  life.add(foam, 'bubbleLife', 0.05, 4, 0.05).name('Underwater life (×)');
  life.add(foam, 'bubbleRise', 0, 3, 0.05).name('Rise speed (×)');
  life.add(foam, 'spread', 0, 3, 0.05).name('Foam spread');

  const growth = gui.addFolder('Bubble growth').close();
  growth.add(foam, 'seedDensity', 0.05, 1.5, 0.01).name('Min. foam density');
  growth.add(foam, 'birthRate', 0, 3, 0.05).name('New bubbles');
  growth.add(foam, 'mergeRate', 0, 3, 0.05).name('Merge rate');
  growth.add(foam, 'largeGrowth', 0, 10, 0.05).name('Large bubble growth');
  growth.add(foam, 'wallSpacing', 0.2, 1.5, 0.01).name('Gap (mm)');
  gui.onChange(update);
  gui.add({ reset: () => gui.reset() }, 'reset').name('Reset settings');
  for (const controller of gui.controllersRecursive()) {
    const help = document.createElement('div');
    help.className = 'foam-help';
    help.id = `foam-help-${controller.property}`;
    help.textContent = descriptions[controller.property as keyof typeof descriptions];
    controller.domElement.after(help);
    for (const input of controller.domElement.querySelectorAll('input, button, select')) {
      input.setAttribute('aria-describedby', help.id);
    }
  }
  gui.close();
  return selectView;
}
