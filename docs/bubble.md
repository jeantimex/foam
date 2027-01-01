# Bubble

[← All scenes](../README.md) · [Open the scene](https://jeantimex.github.io/foam/bubble.html)

![Two soap bubbles drift together in the steel basin, share a wall, become one and burst into drops](images/bubble/bubble.webp)

Two soap bubbles drift together on the water, share a wall and become one. Pull them, poke them, or pop them.

[Controls](#controls) · [The idea](#the-idea) · [How a bubble moves](#how-a-bubble-moves) · [Joining and merging](#joining-and-merging) · [Popping](#popping) · [Water and small bubbles](#water-and-small-bubbles) · [Where the colours come from](#where-the-colours-come-from) · [Drawing it](#drawing-it) · [Settings](#settings) · [What is simplified](#what-is-simplified)

## Controls

| Do this | To |
| --- | --- |
| Drag a bubble | Pull it. Drag one into the other to join them. |
| Click a bubble | Poke it. Small ones get a nudge. |
| Double-click a bubble, or press **P** | Pop it. **P** takes the smallest of the large ones. |
| Click the water | Make a ripple |
| Drag the background | Look around. Release while moving to glide, or hold still before lifting to stop. |
| Scroll or pinch | Zoom |
| **Space**, **R** | Pause, start again |
| **1** to **4** | Beauty, Clay, Mesh and Thickness. Drag the divider to compare a view with Beauty. |

The scene waits for Play, but touching a bubble or the water starts it too.

## The idea

A soap film is a few hundred nanometres of water between two layers of soap. Two things decide its shape: it pulls itself as small as it can, and it cannot squeeze the air it holds. The simulation knows only these two rules. Nobody tells a bubble to be round, or two bubbles to meet at a certain angle.

Everything that moves runs on the CPU, in [src/bubble/sim](../src/bubble/sim). The GPU draws it. The water solver of Basin and Glass is not used here: it is made for splashes and has no notion of a thin film.

| Part | How it is stored | Updates per second |
| --- | --- | ---: |
| Large bubbles | A mesh of triangles each. They start with 2,977 and 1,951 corners at Ultra, or 1,141 and 721 at Lite. | 240 at Lite, 480 otherwise |
| Liquid in their film | Thickness and swirl at every corner | 60 |
| Water | 161 × 161 heights | 120 |
| Drops | Place, speed and radius | 480 |
| Small bubbles | Half a ball each | 60 |

[world.ts](../src/bubble/sim/world.ts) runs them in turn. A computer that cannot keep up shows slower motion, not larger steps.

## How a bubble moves

![Tension pulls a corner of the film in, air pushes back, and a stretched bubble wobbles until it is half a ball](images/bubble/forces.svg)

*The third picture is a cut through the real simulation of a bubble that starts 35 % too tall.*

At Lite, the triangles are larger, so a wave can travel farther between updates. [film.ts](../src/bubble/sim/film.ts) runs these steps 240 times a second at Lite and 480 times a second at the other detail levels:

1. **Pull.** Tension moves every corner in the direction in which the triangles around it lose area fastest.
2. **Move.** Corners move on by their speed. Those at the foot slide on the water but cannot leave it.
3. **Give the air back.** The film now holds a little too little air. It is pushed out everywhere until the volume is right again. How hard it has to be pushed is the pressure in the bubble.
4. **Calm down.** Damping takes away some speed, so that the wobbling ends.

Inertia makes a bubble overshoot, and that is the wobble you see. At rest the result is half a ball which meets the water at a right angle.

Waves run faster in a tighter film. Above a tension of 7 a corner would jump too far in one step and the film would tear itself to shreds, so the step is then split in two.

### Keeping the mesh healthy

![A long edge is split, a short edge collapses and a bad diagonal is flipped](images/bubble/mesh.svg)

Pulling and merging stretch some triangles and crush others. [remesh.ts](../src/bubble/sim/remesh.ts) repairs them while the bubble moves. Press **3** and pull a bubble to watch it. A new bubble starts from rings of hexagons ([dome.ts](../src/bubble/sim/dome.ts)), so that its triangles are nearly equal from the beginning.

## Joining and merging

![A cut through two bubbles that drift together, share a wall, and become one that wobbles](images/bubble/join.svg)

*A cut through the simulation at its real speed. The shared wall is orange.*

1. **Attraction.** Floating bubbles drift together, as cereal does in a bowl of milk. Here this is a pull that grows as they get closer.
2. **Contact.** When they overlap by one and a half edges of the mesh, [join.ts](../src/bubble/sim/join.ts) slices off both caps and sews the openings together with one wall. It is now a single film around two volumes of air.
3. **A double bubble.** The two rules do the rest. Three films that pull equally hard come to rest at 120 degrees. The smaller bubble has the higher pressure, so the wall bulges into the larger one.
4. **The wall goes.** After 2.3 seconds it disappears. Its liquid stays behind as a thick band at the seam, which shows as a streak of colour. The film now holds the air of both bubbles and swings into its new shape.

Turn **Merge by itself** off to keep the wall, and press **Break wall** to end it yourself.

## Popping

![In slow motion, a hole eats the film from the top, leaves a cloud of drops in the shape of the bubble, and the drops fall](images/bubble/pop.svg)

*The same kind of cut in slow motion. The clock shows simulated time.*

- **The hole.** Nothing holds the edge of a hole, so tension pulls it open. The edge collects the liquid in its way, which keeps its speed steady (Taylor 1959, Culick 1960). In [burst.ts](../src/bubble/sim/burst.ts) it crosses a bubble in about an eighth of a second. It runs ahead where the film is thin and lags where it is thick, so it is ragged and not a perfect circle.
- **The drops.** The edge breaks up into some 850 drops. Many are fine and a few are large. For a moment they still draw the shape of the bubble, because the film ahead of the hole does not know yet that it is gone.
- **The fall.** [spray.ts](../src/bubble/sim/spray.ts) lets them fall. Each makes a ring where it lands.
- **The puff.** The air that rushes out presses the water down and blows small bubbles away.
- **The rest.** One or two tiny bubbles stay behind.

Pop one half of a double bubble, and the wall becomes the outside of the other half.

## Water and small bubbles

[water.ts](../src/bubble/sim/water.ts) stores one height for each point of a grid. Every film raises a small crest where it stands, and the pressure inside a bubble presses the water down a little. Ripples are departures from that resting shape. So a bubble that moves, merges or bursts sends out waves without any extra code. Short ripples outrun long ones, as surface tension makes them do in life, and the walls of the basin send them back.

Rings from drops are finer than this grid. [bubbleripples.wgsl](../src/shaders/bubble/bubbleripples.wgsl) adds them in the picture only.

The small bubbles around the large ones ([foam.ts](../src/bubble/sim/foam.ts)) are too small to wobble visibly, so each stays half a ball. They cling to each other and to the large bubbles, ride on the waves and get out of the way. Where two of them touch, [foammesh.ts](../src/bubble/foammesh.ts) finds the plane that cuts both. Each frame, [bubblemesh.wgsl](../src/shaders/bubble/bubblemesh.wgsl) builds the domes and flat shared walls on the GPU. The picture, shadows and reflections all use the same vertices.

## Where the colours come from

![White light comes back from both faces of a film. As the film gets thicker, red, green and blue rise and fall at different rates and their mixture changes colour](images/bubble/colours.svg)

Soap has no colour of its own. Light is mirrored by the front of the film and again by its back. The second reflection travels further, and when the two meet, some wavelengths add up and others cancel. Which ones depends on how thick the film is and on the angle you look from.

[interference.ts](../src/bubble/interference.ts) works this out once, for 1,024 path lengths. It adds up 81 wavelengths from 380 to 780 nm and turns the sum into the colour that an eye would see. The film's shader then only has to look up its thickness. Very thin film is black, and then come silver, yellow, magenta, blue and green. Beyond that the colours repeat and fade into each other.

### Why they move

![Thick film sinks down the bubble while thin film rises from its foot](images/bubble/liquid.svg)

The liquid in the film flows, and it carries the colours along ([flow.ts](../src/bubble/sim/flow.ts)):

- **Draining.** Thick film is heavy and sinks, so the top gets thinner.
- **Rising.** At the foot, the water swaps some of the thick film for thin film. That is lighter and rises in plumes. Real bubbles thin in the same way.
- **Swirling.** The flow stays within the curved film and can neither make nor lose liquid. Air currents keep it going, and if you shake a bubble, the heavy parts lag behind.

![Beauty on the left and the thickness of the film on the right, while the two bubbles join](images/bubble/thickness.webp)

Press **4** to see the thickness itself: dark blue is thin and pale yellow is thick.

## Drawing it

[picture.ts](../src/bubble/picture.ts) draws each picture in this order:

1. **Shadows.** The bubbles are drawn as the sun sees them. Every film in the way takes a little of its light ([bubbleshade.wgsl](../src/shaders/bubble/bubbleshade.wgsl)).
2. **Light through water.** 277,200 rays of sunlight are bent by the waves and land on the steel as bright lines ([bubblephotons.wgsl](../src/shaders/bubble/bubblephotons.wgsl)).
3. **The mirror image.** The bubbles are drawn upside down, for the water to reflect.
4. **The basin.** A few rays for each pixel find steel, water, wood, room and tap ([bubbleview.wgsl](../src/shaders/bubble/bubbleview.wgsl)).
5. **The films.** Each one is laid over what is behind it. It mirrors the basin and the room, coloured by its thickness. At a flat angle a film mirrors far more light, which is why bubbles look clear in the middle and bright at the rim ([bubblefilm.wgsl](../src/shaders/bubble/bubblefilm.wgsl)).
6. **The lens.** Bright places get a soft glow, and light becomes colours on the screen.

Steel, wood, room and the light that bounces between the walls come from Basin ([steel.wgsl](../src/shaders/basin/steel.wgsl), [bounce.wgsl](../src/shaders/basin/bounce.wgsl)). The tap is the one of [Water Tap](basin.md#water-tap-a-scene-in-progress) ([faucet.wgsl](../src/shaders/basin/faucet.wgsl)). It is only for show, and no water runs.

## Settings

| Setting | Default | Range | What changes |
| --- | ---: | ---: | --- |
| Surface tension | 6.5 | 1–14 | How hard the film pulls. Higher values make bubbles wobble faster and burst faster. |
| Damping | 1.6 | 0–4 | How quickly wobbling dies down. At 0 it lasts very long. |
| Merge by itself | on | | The wall between two joined bubbles disappears after 2.3 seconds. |
| Light | 1 | 0.2–2 | Brightness of the room and the sun. |
| Film colors | 1 | 0–1 | Strength of the colours. 1 is as in life, and at 0 the film is colourless. |

**Resolution** sets the sharpness of the picture. Lower it if playback is slow.

**Detail** sets the number of triangles in each bubble and the sharpness of the rings from falling drops. Phones start at Lite and computers at Medium. Ultra uses the original full mesh. Changing detail reloads the scene.

Lite also samples eight reflection directions per pixel on the basin and floor. The other levels sample 16 on steel and 24 on wood. The triangle counter counts the bubble meshes once, regardless of the work spent on lighting, shadows and reflections.

To check playback on a phone, open `bubble.html?stats=1` and press Play. The numbers update once a second and stay visible when paused. **fps** counts frames submitted for rendering. **Speed** compares simulated time with elapsed time. **Physics** measures CPU time spent on simulation per submitted frame. **Queue skips** shows the percentage of animation callbacks skipped while two frames were still pending. It can indicate rendering delays, but does not measure GPU execution time directly.

Some things to try:

- Set **Surface tension** to 1 and poke a bubble, then do the same at 14.
- Set **Damping** to 0 and pull a bubble far to the side before you let go.
- Turn **Merge by itself** off, wait for the wall, and pop only one half.
- Pause in Thickness and drag the divider across a streak of colour.

## What is simplified

- **Speeds are chosen by eye.** Tension is not in real units. Real films burst faster than this one.
- **Air is only a volume.** It has pressure but does not flow. Its currents on the film and its puff when a bubble bursts are added by hand.
- **Attraction is a formula.** The bubbles are not pulled by the simulated shape of the water.
- **The wall between two bubbles vanishes at once**, without a hole that grows. The time until then is fixed and does not depend on how thin the wall is.
- **Bubbles do not mirror each other**, only the basin, the room, the tap and the water.
