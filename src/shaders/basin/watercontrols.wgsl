struct WaterControls {
  tint: vec3f,
  transparency: f32,
  reflections: f32,
  /// Negative selects PIC, with affine transfer set separately by params.apic.
  flipDamping: f32,
  wallDrag: f32,
  filmDrag: f32,
}

@group(0) @binding(10) var<uniform> waterControls: WaterControls;
