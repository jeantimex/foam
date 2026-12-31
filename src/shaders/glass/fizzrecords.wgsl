/// One tiny bubble in the glass, 32 bytes. A radius of 0 marks a free slot.
struct Fizz {
  position: vec3f, // metres from the corner of the grid
  radius: f32, // metres
  velocity: vec3f, // m/s
  /// Seconds left at the surface. Under water it does not run out.
  life: f32,
}

struct FizzSettings {
  /// Particles in use, about.
  water: u32,
  /// Chance of a birth in a hard plunge.
  births: f32,
  /// Size of all bubbles, 1 as in the panel's default.
  size: f32,
  /// Speed at which they rise, 1 as in the panel's default.
  rise: f32,
  /// How readily two that touch become one, 1 as in the panel's default, 0 for never.
  merging: f32,
  /// How much harder water must collide to drag air under.
  threshold: f32,
  /// Share of births from tumbling and from stirring.
  tumbling: f32,
  stirring: f32,
  /// Time at the surface, and how much bubbles stray from the current.
  life: f32,
  spread: f32,
  /// How much more readily large bubbles merge than small ones.
  growth: f32,
  /// 1 if bubbles hold together as foam at the surface, 0 if they burst there.
  holds: f32,
}
