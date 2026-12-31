// Basin-only settings, in the order uploaded by Tank.updateSettings.
struct FoamControls {
  birthRate: f32,
  mergeRate: f32,
  largeGrowth: f32,
  wallSpacing: f32,
  opacity: f32,
  upperLight: f32,
  lowerLight: f32,
  detail: f32,
  arcWidth: f32,
  backing: f32,
  capHeight: f32,
  stirFoam: f32,
  bubbleTint: vec3f,
  shadow: f32,
  filmTint: vec3f,
  filmBrightness: f32,
  airRate: f32,
  impactThreshold: f32,
  tumbleRate: f32,
  seedDensity: f32,
  birthSize: f32,
  /// Brightness of the finished picture.
  light: f32,
}

@group(0) @binding(7) var<uniform> controls: FoamControls;

// Height as a fraction of the rim diameter. Keep tiny caps low and
// the footprint fixed: sink = (r² - h²) / (r² + h²) for a spherical cap.
fn cap_sink(radius: f32) -> f32 {
  let ratio = mix(1.0 / 3.0, 2.0 * controls.capHeight, smoothstep(0.0014, 0.0032, radius));
  return (1.0 - ratio * ratio) / (1.0 + ratio * ratio);
}
