# Foam

**[Open the live demo](https://jeantimex.github.io/foam/) · [View on GitHub](https://github.com/jeantimex/foam) · [Compare the scenes](#compare-basin-and-glass) · [Follow a bubble](#how-foam-forms) · [Tune the simulation](#parameter-guide) · [Run locally](#run-locally)**

Foam is a real-time WebGPU simulation of the bubbles that form when a stream hits a pool. Watch the point of impact, then follow the white streaks downstream. The water turns white almost immediately. The larger, clear bubbles often appear later, away from the strongest part of the jet.

There are three scenes. **Basin** and **Glass** share one water solver, one set of rules for bubbles and one settings panel, and differ in their values. **Foam**, the first setting, turns foam on or off in either. **Bubble** shows [soap bubbles](#play-with-soap-bubbles) and has a simulation of its own.

[![A stream falls into the steel basin beside a ribbon of foam, with live particle counts in the upper right](docs/images/hero.png)](https://jeantimex.github.io/foam/)

## Water Tap, a scene in progress

This scene is not ready yet, so the menu does not list it. Open the demo with `?scene=tap` to try it. **Basin** starts empty and feeds water down a chute. **Water Tap** starts with a shallow pool in the same basin. A brushed steel faucet sends a round jet directly into the water. Press Play to follow the camera down to the impact.

For a controlled comparison, keep **Jet speed** at 1.65 m/s and **Jet radius** at 0.038 m. Try **Aeration** at 0, then at 0.8. A clear jet can still trap air on impact. The cloudy jet also releases bubbles around the impact point, where small caps collect and merge. Watch the leading edge of the cluster for larger, transparent bubbles.

**Bubble size** scales the initial radius of submerged air parcels. **Burst rate** controls how quickly caps pop, even when the particles underneath survive. A larger jet radius increases the water supply quadratically, so the tap reaches its automatic shutoff sooner. Press **T** to toggle it manually.

**Recirculation** scales a local approximation of the rolling current around the jet. The descending stream carries air into the pool. The submerged flow spreads outward and buoyancy carries bubbles up. At the surface, the return current pulls small bubbles back toward the jet. Fresh arrivals push the larger caps toward the outside, where their chance of bursting increases. A direct hit from the jet can also break a cap. At zero recirculation, the underlying velocity field still moves bubbles. To see the lag between injection and surfacing, turn off the tap and watch the remaining bubbles rise in Particles view.

Under the tap, air starts as many bubbles of about 1–3 mm radius. [coalesce.wgsl](src/shaders/basin/coalesce.wgsl) lets those that meet under water combine their gas, most often in the crowd below the jet. Small bubbles rise slowly and large ones overtake them, so both reach the surface. [rising.wgsl](src/shaders/basin/rising.wgsl) draws each one where refraction shows it, dimmer and softer with depth. At the surface the same sphere pushes through as a growing cap, which can merge again or burst.

**Raft drift** scales a surface current that carries bubbles towards the open side of the basin, away from the walls nearest the jet. The current slows downstream, so caps crowd together, merge and leave the largest ones near the tip. Its direction and speed are set by hand to resemble filmed rafts. They are not solved from the walls. At zero, caps stay in a round cluster at the jet.

The workflow below describes Basin. Water Tap allows detached caps to survive away from dense foam and uses a separate growth limit. Its settings approximate filmed bubble motion and appearance.

## Pour a glass of water

![A tall glass on walnut boards fills with water. A stream splashes, drags in fine bubbles and ends, and the bubbles rise](docs/images/glass/pour.webp)

Open the gear and choose **Glass** under **Scene**, or open [glass.html](glass.html), and press Play. Water pours into a tall glass with a heavy foot, in slow motion. The same liquid solver fills it, and everything is ten times as large as in life, which makes water move about three times slower. A stream drags fine bubbles under. They follow the currents, rise and gather at the waterline.

![A stream falls into a half-full glass that stands on dark boards and mirrors a window in its thick foot](docs/images/glass/glass.jpg)

- [fizz.wgsl](src/shaders/glass/fizz.wgsl) creates bubbles where fast water plunges into slower water, carries them and lets them burst. [fizzmerge.wgsl](src/shaders/glass/fizzmerge.wgsl) joins those that touch, and with **Foam** on, [fizzpack.wgsl](src/shaders/glass/fizzpack.wgsl) makes them give way to each other.
- The rules for all this are shared with Basin ([bubbles.wgsl](src/shaders/shared/bubbles.wgsl)). [glassrules.wgsl](src/shaders/glass/glassrules.wgsl) holds the numbers of the glass.
- [glassview.wgsl](src/shaders/glass/glassview.wgsl) follows each ray through air, glass and water with refraction, Fresnel reflection, total internal reflection and dispersion. A partly mirrored ray shows the room directly, and only totally reflected light is followed further. After several total reflections it fades to the mean light of the room, because a single ray would show as noise.
- The room, the sun and the walnut boards are those of Basin ([surroundings.wgsl](src/shaders/basin/surroundings.wgsl), [boards.wgsl](src/shaders/basin/boards.wgsl)). The boards are enlarged four times, and the room is turned so that its window stands to the left.

Press **T** to turn the stream on or off, **R** to start again, and drag with the right button to stir.

### Look behind the picture

| Clay | Particles |
| --- | --- |
| ![Beauty on the left. On the right the same water as grey clay, with pale bubbles inside](docs/images/glass/view-clay.jpg) | ![Beauty on the left. On the right thousands of blue dots for the water and mint discs for the bubbles](docs/images/glass/view-particles.jpg) |

Choose a view in the settings, or press **1** for Beauty, **2** for Clay and **3** for Particles. Drag the divider to compare it with Beauty.

- **Clay** shows the shape of the water without reflections and without bending any light. Bubbles are pale balls that fade with the depth of water in front of them. Things appear in other places than in Beauty, because there the glass and the water work like a lens.
- **Particles** shows what the solver moves: blue dots for the water and mint discs for the bubbles, which have their real size unless that is too small to see. Bubbles are drawn in front of the water, which would hide them otherwise. Set **Water particle size** to 0 to see the bubbles alone ([glassgrains.wgsl](src/shaders/glass/glassgrains.wgsl)).

### Why are there only little bubbles?

![Close view of the glass: hundreds of separate, tiny bubbles below the churning surface](docs/images/glass/bubbles.jpg)

Basin grows large caps and white foam. The glass shows only fine, separate bubbles, as a glass of clean water does. In life there are three reasons:

1. **The plunge breaks air up.** Where the stream dives in, the water shears strongly and tears trapped air into small pieces.
2. **Large bubbles do not stay.** They rise quickly and are gone within a moment. Small ones rise so slowly that the currents carry them all through the glass, so these are the ones you see.
3. **Clean water makes no foam.** Soap, protein or dirt keeps the thin film around a bubble from draining. Without them a bubble bursts soon after it reaches the surface, before caps can crowd together, merge and grow.

The scene builds in a part of this instead of deriving it. Bubbles are born with a radius of 1.7–4.2 mm, which is 0.17–0.42 mm in a glass of real size, and most are near the lower end. At the surface they burst within seconds, because **Foam** is off. The solver does not simulate air, so a large pocket under the splash simply closes. Basin assumes water that holds foam: its bubbles gather in dense patches, support each other and merge ([how foam forms](#how-foam-forms)).

Bubbles in the glass can merge too. When two touch, they may become one that holds the gas of both, and it rises faster ([fizzmerge.wgsl](src/shaders/glass/fizzmerge.wgsl)). Nothing pulls them together, and there are only about two thousand in the whole glass, so they seldom meet and most stay tiny. **Merge rate** sets how readily they join when they do.

### Turn foam on

| **Foam** off (default) | **Foam** on |
| --- | --- |
| ![Clear surface with a few bubbles below it](docs/images/glass/foam-off.jpg) | ![White bubbles crowd along the edge of the water](docs/images/glass/foam-on.jpg) |

Both pictures show the glass after 8 seconds, with every other setting at its default. With foam on, four things change at the surface:

- Bubbles age far more slowly. **Surface life** scales this.
- They come to rest at the surface and push each other apart where they overlap. Large ones hardly move, and small ones give way.
- Those that nearly touch are drawn together a little, so they gather in clusters, most of them along the wall.
- They merge more rarely than under water, because the walls between bubbles in foam last.

Bubbles that stand above the water are drawn as thin white films. Raise **Air entrainment** for more foam.

### Settings of the glass

Each row changes one setting and leaves the others at their defaults.

| Setting | Low | Default | High | What changes |
| --- | --- | --- | --- | --- |
| **Stream (×)**<br>0.3–1.6 | ![Thin stream, little water](docs/images/glass/stream-low.jpg)<br>0.4 | ![Default stream](docs/images/glass/default.jpg)<br>1 | ![Thick stream, nearly full glass](docs/images/glass/stream-high.jpg)<br>1.6 | Cross-section of the stream. All three pictures are taken after 3 seconds. A thicker stream fills the glass sooner and splashes higher. |
| **Fill level (×)**<br>0.4–1.12 | ![Glass filled less than half](docs/images/glass/fill-low.jpg)<br>0.53 | ![Glass filled to the default height](docs/images/glass/settled.jpg)<br>1 | ![Glass filled almost to the rim](docs/images/glass/fill-high.jpg)<br>1.12 | Height of the water at rest at which the stream stops. At 1 it stands 21 cm below the rim of the enlarged glass, which is 2 cm in life. |
| **Air entrainment**<br>0–3 | ![Splash without bubbles](docs/images/glass/bubbles-low.jpg)<br>0 | ![Default number of bubbles](docs/images/glass/default.jpg)<br>1 | ![Dense cloud of bubbles](docs/images/glass/bubbles-high.jpg)<br>2 | How readily air is dragged under. At 0 the water stays clear. |
| **Bubble size (×)**<br>0.5–2 | ![Very fine bubbles](docs/images/glass/size-low.jpg)<br>0.5 | ![Default bubbles](docs/images/glass/default.jpg)<br>1 | ![Bubbles of twice the size](docs/images/glass/size-high.jpg)<br>2 | Radius of bubbles born from now on. Larger ones also rise faster. |
| **Merge rate**<br>0–10 | ![Only tiny bubbles](docs/images/glass/merging-low.jpg)<br>0 | ![Tiny bubbles and a few larger ones](docs/images/glass/merging-default.jpg)<br>1 | ![Fewer bubbles, and more large ones](docs/images/glass/merging-high.jpg)<br>10 | How readily bubbles that touch become one. At 0 they all keep the size they were born with. |
| **Rise speed (×)**<br>0–3 | ![Many bubbles still hang in the water](docs/images/glass/rise-low.jpg)<br>0.2 | ![Some bubbles are left](docs/images/glass/rise-default.jpg)<br>1 | ![Hardly any bubbles are left](docs/images/glass/rise-high.jpg)<br>3 | How fast bubbles rise through the water. The pictures show the end of the stream: slow bubbles still hang in the water, and fast ones have left. |
| **Dispersion**<br>0–4 | ![Foot of the glass without coloured edges](docs/images/glass/dispersion-low.jpg)<br>0 | ![Foot of the glass with faint coloured edges](docs/images/glass/dispersion-default.jpg)<br>1 | ![Foot of the glass with wide rainbows](docs/images/glass/dispersion-high.jpg)<br>4 | How far glass and water bend colours apart. Look at the edges in the foot. |
| **Light**<br>0.2–2 | ![Dark scene](docs/images/glass/light-low.jpg)<br>0.4 | ![Default light](docs/images/glass/default.jpg)<br>1 | ![Bright scene](docs/images/glass/light-high.jpg)<br>1.8 | Brightness of the room and the sun. |

The panel has more settings, the same as in Basin ([parameter guide](#parameter-guide)). **Speed** (0.1–1.5, default 1) changes the pace of time, **Upper highlight** the points of light on the bubbles, and **Water color** and **Transparency** turn water into a coloured drink. **Detail** sets the grid and the number of particles, and reloads the scene. **Resolution** sets the sharpness of the picture. The pictures use High.

## Play with soap bubbles

![Two soap bubbles share a wall in the steel basin. Small bubbles float around them](docs/images/bubble/bubble.jpg)

Choose **Bubble** under **Scene**, or open [bubble.html](bubble.html), and press Play. Two soap bubbles drift together on the water, share a wall, and become one.

- **Drag** a bubble to pull it, **click** to poke it and **double-click** to pop it. Click the water to make a ripple. Drag beside the basin to look around and scroll to zoom. Touching a bubble or the water starts the playback.
- **P** pops a bubble, **R** starts again and **Space** pauses. Keys 1 through 4 switch between Beauty, Clay, Mesh and Thickness.

![A bubble bursts into fine drops](docs/images/bubble/pop.jpg)

The bubbles do not use the water solver of the other scenes. They run on the CPU ([src/bubble/sim](src/bubble/sim)):

- [film.ts](src/bubble/sim/film.ts) treats each film as a mesh. Surface tension pulls it tight while the air inside keeps its volume, so a lone bubble becomes half a ball, and joined ones meet at 120 degrees.
- [flow.ts](src/bubble/sim/flow.ts) lets the liquid in a film swirl and drain. Its thickness gives the colours: [interference.ts](src/bubble/interference.ts) works them out from the wavelengths of light. The **Thickness** view shows it directly.
- [burst.ts](src/bubble/sim/burst.ts) opens a hole that eats the film and throws off drops, and [water.ts](src/bubble/sim/water.ts) carries the waves.

The tap behind the basin is the one of Water Tap ([faucet.wgsl](src/shaders/basin/faucet.wgsl)). Here it is only for show and no water runs. The steel, the wood, the room and the way light bounces between the walls are the same as in Basin ([steel.wgsl](src/shaders/basin/steel.wgsl), [bounce.wgsl](src/shaders/basin/bounce.wgsl)).

## Compare Basin and Glass

Both scenes use the same water solver, and in both, air enters where fast water plunges into slower water. They also share the rules for bubbles in [bubbles.wgsl](src/shaders/shared/bubbles.wgsl): how water traps air, how fast a bubble rises, when two become one, and how they make room for each other. Each scene gives these rules its own numbers: [basinrules.wgsl](src/shaders/basin/basinrules.wgsl) and [glassrules.wgsl](src/shaders/glass/glassrules.wgsl).

Two things stay separate. Each scene stores and draws bubbles in its own way: Basin has far too many to draw one by one, so it shows a white film with clear caps in it, while Glass draws every bubble. And each has its own code for how foam drifts, holds together and ages at the surface.

| | Basin | Glass |
| --- | --- | --- |
| **Stands for** | Water that holds foam (**Foam** on) | Clean water (**Foam** off) |
| **What you look at** | The surface, from above | The water, from the side |
| **Bubbles start as** | Fine white foam. Where it is dense, clear caps of 1–1.4 mm radius open in it | Single bubbles of 1.7–4.2 mm radius, in a scene ten times as large as life |
| **At the surface** | They crowd into patches that hold together and shelter the caps in them | Each floats alone and bursts within seconds. With **Foam** on, they push each other apart, cling together and last |
| **Merging needs** | Contact, dense foam around the pair, and a current that presses them together | Contact, and some luck |
| **Largest radius** | 8.5 mm | 14 mm by merging |
| **Code** | [plunge.wgsl](src/shaders/basin/plunge.wgsl), [packing.wgsl](src/shaders/basin/packing.wgsl), [diffuse.wgsl](src/shaders/whitewater/diffuse.wgsl) | [fizz.wgsl](src/shaders/glass/fizz.wgsl), [fizzmerge.wgsl](src/shaders/glass/fizzmerge.wgsl), [fizzpack.wgsl](src/shaders/glass/fizzpack.wgsl) |

### Same settings, different values

Both scenes have the same settings in the same order ([panel.ts](src/basin/panel.ts)). Many start at the same number. These do not:

| Setting | Basin | Glass | Why |
| --- | ---: | ---: | --- |
| Foam | on | off | Basin's water holds foam. The glass is filled with clean water. |
| Wall drag | 2.5 | 0.3 | Glass is smoother than brushed steel. |
| Water film drag | 10 | 1 | Drops cling to the steel chute. The wall of the glass sheds water. |
| Pressure iterations, High | 36 | 32 | The glass holds a smaller body of water. |
| Stir radius (cm) | 6 | 7 | The glass is ten times life size. |
| Stir foam | 1 | 0 | Stirring clean water gently makes no foam. |
| Large bubble growth | 3.5 | 1 | Foam presses large caps together. In Glass a large bubble merges as readily as a small one. |
| Dispersion | – | 1 | Steel and a shallow pool part colours too little to see. |

Equal numbers do not give equal results, because each scene applies them to its own bubbles. At a **Merge rate** of 1, for example, Basin merges far more bubbles, because its foam keeps them in touch.

Some settings are greyed out in Glass, and the line below each says why. They shape the foam film (**Film color**, **Film brightness**, **Film opacity**, **Foam shadow**, **Foam around bubbles**, **Fine bubbles**), the caps on top of it (**Large bubble height**, **Highlight width**, **Lower rim**) or life in a crowd (**Underwater life**, **Min. foam density**, **New bubbles**, **Gap**). Glass draws each bubble instead of a film with caps, so it has no use for them, even with **Foam** on.

### Settings for the result you want

Each row lists every setting that differs from the defaults. To repeat one, set the values, then press **R**. The pictures use High detail and show Basin after 14 seconds and Glass after 4.2 seconds, unless noted. Basin is seen from closer than its own camera shows it.

| Goal | Basin | Glass | Why it works |
| --- | --- | --- | --- |
| **Defaults** | ![White foam patches with clear caps of many sizes](docs/images/compare/basin-default.jpg) | ![Many tiny separate bubbles in the glass](docs/images/compare/glass-default.jpg) | The same kind of plunge gives a foam raft in one scene and loose bubbles in the other, because **Foam** is on in Basin and off in Glass. |
| **Clear water** | ![Clear pool without foam](docs/images/compare/basin-clear.jpg)<br>Air entrainment 0 | ![Clear water without bubbles](docs/images/compare/glass-clear.jpg)<br>Air entrainment 0 | No air enters. The water moves exactly as before, because bubbles do not push it in either scene. |
| **Only fine bubbles** | ![White foam without clear caps](docs/images/compare/basin-fine.jpg)<br>New bubbles 0 | ![Fine mist of very small bubbles](docs/images/compare/glass-fine.jpg)<br>Bubble size 0.5, Merge rate 0 | In Basin the large bubbles are caps that open in the foam, so stop new caps and the white film stays. In Glass the size at birth decides, and without merging nothing grows. |
| **Larger bubbles** | ![Foam with large clear caps](docs/images/compare/basin-large.jpg)<br>Merge rate 3, Large bubble growth 8 | ![Fewer bubbles, some of them large](docs/images/compare/glass-large.jpg)<br>Bubble size 1.5, Merge rate 10 | Basin's foam keeps caps pressed together, so a higher merge rate has much to work on. In Glass bubbles seldom meet. Merging alone changes few of them, so start with larger ones. |
| **Bubbles that stay longer** | Default after 20 s<br>![Thin remains of foam](docs/images/compare/basin-default-late.jpg)<br>Surface life 4, Underwater life 4<br>![Broad foam patches remain](docs/images/compare/basin-lasting-late.jpg) | Default after 6.5 s<br>![Few bubbles are left](docs/images/compare/glass-default-late.jpg)<br>Rise speed 0.2<br>![More bubbles still hang in the water](docs/images/compare/glass-lasting-late.jpg) | Basin's foam ends by ageing, so give it more life. Bubbles in Glass do not age under water. They end at the surface, so make them arrive later. |
| **Foam the other way round** | ![Pool without foam](docs/images/compare/basin-other.jpg)<br>Foam off | After 8 s<br>![White bubbles crowd along the edge of the water in the glass](docs/images/compare/glass-other.jpg)<br>Foam on | Without foam, bubbles burst when they reach the surface. With it they stay, and neighbours hold them. In the glass they gather along part of the wall. Raise **Air entrainment** for more. |

### When no setting is enough

- **A thick head of foam**, as on beer, needs far more bubbles than the glass has room for (16,384 at High), and gas that keeps coming out of the liquid. **Foam** gives a thin layer.
- **Other rules for bubbles** in one scene, such as how hard water must plunge to trap air, are the numbers in its rules file.
- **Other sizes at birth** in Glass are set by `SMALLEST` and `LARGEST` in [fizz.wgsl](src/shaders/glass/fizz.wgsl). **Bubble size** scales both.
- **A higher limit for growth** is `rules.limit` in [glassrules.wgsl](src/shaders/glass/glassrules.wgsl). In Basin a cap must also have dense foam around it ([how a visible bubble grows](#4-how-a-visible-bubble-grows)).

## The idea

![Real foam floating over a rocky bed, with larger bubbles clustered inside patches of fine white foam](docs/images/real-foam-reference.png)

*Reference photograph of real foam and bubbles.* Look at the small patch on the right. A cluster of large, clear bubbles sits near its centre, surrounded by a dense fringe of tiny bubbles.

Start with many tiny bubbles. Let the water carry them, collect them into patches and press neighbouring bubbles together. How much of the larger pattern can emerge from those local interactions?

The simulation answers that question at two scales. **Fine foam** is a population of moving particles. Each represents an amount of unresolved foam. Their local density gives the white layer its shape. **Clear bubbles** are individual domes, called *caps* here. A surface particle can carry one cap. It needs room to appear, surrounding foam to support it and a closing neighbour to grow by merging.

That distinction explains why a hard impact can produce a bright white streak full of tiny bubbles while a gentler current a few centimetres away produces larger ones. The impact supplies air. The flow brings particles together. Violent motion can also burst the caps.

### Inspect one frame

These three crops show the same moment, ten seconds into the high-detail simulation. Follow the curved white band just to the right of the falling water.

| Water alone | Whitewater particles | Finished frame |
| --- | --- | --- |
| ![Water surface with foam coverage disabled](docs/images/water.jpg) | ![Dense mint surface particles, pale submerged bubbles and orange spray](docs/images/particles.jpg) | ![The same curved band shaded as a white film with clear caps](docs/images/foam.jpg) |
| Beauty with **Foam & bubbles** at 0 | Particles with **Water particle size** at 0 | Beauty with **Foam & bubbles** at 1 |

Press **Play**, wait for the white band, then press **Space**. Click the gear in the upper left to open **WebGPU Foam**. Try the settings above without advancing time. Press **3** and drag the divider to compare Particles with Beauty. Mint dots are surface foam, pale blue dots are submerged bubbles and orange dots are spray. The dots show simulation records. The final image also contains fine detail added during shading.

## How foam forms

This section follows Basin, with **Foam** on. The functions for trapping air, rising, merging under water and making room are in [bubbles.wgsl](src/shaders/shared/bubbles.wgsl), and Glass uses them too. The numbers quoted here are Basin's, from [basinrules.wgsl](src/shaders/basin/basinrules.wgsl).

The diagrams below are animated schematics. The simulation frames above come directly from the WebGPU renderer.

### 1. Where does air enter the water?

![Side view of a stream slowing down, trapping air and carrying bubbles under the surface before they rise](docs/images/entrainment.svg)

A fast stream sliding along the chute has plenty of speed. Why does most foam appear at the pool? The shader asks **how much slower is the water ahead, and is there enough of it to trap air?**

After the liquid solver updates the water, [plunge.wgsl](src/shaders/basin/plunge.wgsl) visits each active liquid particle. It rejects isolated drops and deeply buried particles. The local water fill must be at least 0.35 and at least one probe two grid cells above or to the sides must read 0.40 or less.

For a candidate moving in direction `d`, the shader samples the fluid ahead. Here `dx` is one liquid grid cell and `ramp(a, b, x)` rises smoothly from zero at *a* to one at *b*.

```text
ahead      = position + 2.5 × dx × d
slowdown   = (speed − dot(velocity(ahead), d)) / impactThreshold
depth      = ramp(0.30, 0.80, fill(position + 6 × dx × d))
plunge     = ramp(0.45, 1.70, slowdown)
           × ramp(0.50, 0.80, fill(ahead))
           × (0.03 + 0.97 × depth)
```

At the default threshold, a stream moving at 2 m/s into water moving at 1 m/s in the same direction has a 1 m/s slowdown. It falls inside the active range. Double **Impact threshold** and the effective slowdown drops to 0.5 m/s, barely above onset. A shallow sheet also gets as little as 3% of the deep-water contribution.

Two other paths can supply air.

- **Tumbling** uses the larger of local spin and 3.5 times the magnitude of compressive velocity gradients, adjusted for cell size. Its ramps cover 38–120 s⁻¹ and 0.5–1.6 m/s. Its default peak contribution in deep water is 0.03.
- **Stirring** looks for moving, tumbling water converging on slower water near an active pointer. Its influence fades between 20 and 40 cm from the pointer, so a wave can break beyond the brush itself.

The strongest of the three contributions wins. This keeps the same collision from counting three times. **Air entrainment** scales the result. The shader multiplies by the volume represented by the liquid particle, a quality-dependent rate and the time step. Random rounding lets a small expected count occasionally produce a particle. Each invocation emits at most eight.

### 2. One particle can be spray, foam or a submerged bubble

Both scenes probe for water below the disturbance. At a tap impact, [plunge.wgsl](src/shaders/basin/plunge.wgsl) releases air into a filled cell below the estimated pool surface. In Basin the probe follows the incoming flow downwards. Thin sheets on the chute can still generate surface froth where the probe finds too little water.

**Underwater merging.** Each submerged parcel carries an amount of gas proportional to its radius cubed. [coalesce.wgsl](src/shaders/basin/coalesce.wgsl) shifts a 3D grid every foam step and samples one candidate pair per hash bucket. The actual 3D distance and relative velocity determine whether the pair can merge. **Merge rate** controls the probability. The survivor inherits the combined volume and a volume-weighted position and velocity. Its new radius is `(r₁³ + r₂³)^(1/3)`. Two equal bubbles give a radius about 1.26 times the original. Sampling limits GPU work and can miss some contacts.

Each [whitewater record](src/shaders/shared/records.wgsl) has a velocity, identity and randomized life budget. [diffuse.wgsl](src/shaders/whitewater/diffuse.wgsl) samples the local water fill to decide how each record moves. Larger parcels rise faster relative to the surrounding water. A sufficiently strong downward current can still carry them deeper.

| Environment | State | Motion |
| --- | --- | --- |
| Almost empty space, with air below | Spray | Gravity and air drag carry the droplet until it lands or hits a solid. |
| Near the water surface | Foam | Local flow carries it sideways. A correction toward 0.45 fill keeps it on the moving surface where the fill gradient is clear. |
| Surrounded by water | Bubble | Water velocity plus an upward drift of 0.06–0.38 m/s at default rise speed. Crowded clouds also diffuse sideways and vertically. |

The previous state matters. A submerged bubble can stay submerged at 0.80 fill. A surface speck needs 0.95 fill to submerge by that same test. Both have a second test that also samples water overhead. This difference prevents small ripples from repeatedly switching the particle between states.

A particle carries its remaining life through these transitions. At birth the budget is `min(8, 0.1 − 2.2 ln(U))` for a uniform random sample *U* bounded away from zero. In this scene, one second on the surface spends `1 / (5 × surfaceLife)` units. One second underwater spends `0.12 / bubbleLife`. Spray has its own shorter limits. A particle disappears when its budget runs out, while a cap can burst and leave its carrier alive.

### 3. How scattered specks become a patch

![Top view of surface particles drifting together, a density map and the resulting patch](docs/images/gathering.svg)

Imagine following two specks on the edge of a patch. The current moves both downstream. The speck closer to the patch also feels a sideways pull toward its neighbours. Inside the patch, crowding pushes back. The balance lets a patch travel while keeping a recognizable edge.

1. [scatter.wgsl](src/shaders/whitewater/scatter.wgsl) counts surface particles on a horizontal map with **6 mm cells**. Submerged bubbles go into a separate 3D grid. Spray contributes to neither count.
2. [raft.wgsl](src/shaders/whitewater/raft.wgsl) smooths the count over a 5 × 5 neighbourhood using weights `[1, 4, 6, 4, 1] / 16` along each axis. It converts the result to layers. **One layer** means enough foam to cover the local area once. The conversion accounts for how much foam each particle represents.
3. [cohere.wgsl](src/shaders/whitewater/cohere.wgsl) blurs the map over a wider neighbourhood and combines attraction toward nearby foam with resistance to crowding. Each cell stores a scalar potential. Foam slides downhill along its negative gradient.
4. [diffuse.wgsl](src/shaders/whitewater/diffuse.wgsl) adds that sideways drift to the water velocity, small eddies and a random walk. The slide speed is capped at 0.32 m/s. Strong shear weakens the gathering effect, and dense patches damp the eddies and jitter.

As horizontal water speed drops from 0.18 to 0.05 m/s, the packed-foam path damps horizontal motion to zero. A still patch can keep its shape while its particles age.

In moving water, **Foam spread** can stretch a patch into fine strands even when the amount of air entering the water stays the same. The control scales the small eddies. The density field still gathers particles when spread is zero.

### 4. How a visible bubble grows

![Three cases for cap contact. Stationary neighbours stay separate, a thin strand lacks support, and a closing pair in a dense patch can merge](docs/images/merging.svg)

**Seeding.** A surface particle without a cap can try to grow one. [packing.wgsl](src/shaders/basin/packing.wgsl) first tests a probability of `birthRate × dt / 0.15` per packing attempt. Local density must reach **0.35 layers** by default in Basin. Its film seeds start at 1–1.38 mm before quantization, or larger if the parcel brings more gas from below. Water Tap requires a parcel of gas and uses its accumulated radius directly. If the cap would overlap an existing neighbour including the requested gap, the attempt fails. The parcel spends its stored gas only when it successfully exposes a cap.

**Spacing.** [claim.wgsl](src/shaders/basin/claim.wgsl) snapshots positions and radii and keeps the largest cap in each 2 mm map cell. Caps more than 20 mm apart vertically ignore each other. For each nearby pair, the shader computes

```text
overlap = radiusA + radiusB + gap − horizontalDistance
strain  = overlap / min(radiusA, radiusB)
```

Positive overlap makes the pair push apart. The smaller cap moves farther because the weights scale with radius cubed. Each cap remembers the neighbour with the greatest strain and sums the strain from all contacts. A correction moves a cap at most 0.33 mm per packing pass.

**Support.** A dense line can be only one bubble wide. The shader looks 12 mm away in four directions and uses the thinnest of those samples. A smooth ramp from 0.10 to 0.44 layers turns it into a support value from zero to one. The local radius limit interpolates from the seed radius to **8.5 mm** using support squared. A cap that drifts onto a narrow strand gradually shrinks toward that limit.

**Why the edges stay fine.** Imagine two caps with the same 1.2 mm seed radius and the same density at their centres. At the edge of a patch, the weakest of the four samples might be just 0.10 layers. That leaves the radius limit at 1.2 mm. Halfway through the ramp, at 0.27 layers, support is 0.5 and the limit is only 3.03 mm. Deep in the patch it can reach 8.5 mm. These are ceilings. Even in the densest foam, a pair drifting side by side has no closing speed and cannot merge.

**Merging.** The pair must actually be closing along the line between their centres. The squeeze factor rises from zero at 4 mm/s to one at 45 mm/s. Support must exceed 0.35 and each candidate must be below 95% of its local limit. This 0.35 is a dimensionless support test, separate from the adjustable seed density.

```text
rate = mergeRate × growth × support × squeeze
     × (15 × summedStrain + 155 × closingSpeed) / resistance
```

Here closing speed is in m/s. The shader compares a shared random sample for the pair with `rate × dt`. Resistance increases roughly with the cube of the larger radius. **Large bubble growth** helps established caps overcome that slowdown, especially inside a well-supported patch.

Only mutual choices merge. If A chooses B and B chooses C, A cannot absorb B on that pass. A successful pair combines its volume proxy and moves the surviving cap to the volume-weighted horizontal centre.

```text
newRadius = (radiusA³ + radiusB³)^(1/3)
```

Two 2 mm caps produce a radius of about **2.52 mm** before rounding. A result above 8.5 mm is rejected. The smaller carrier returns to fine foam. [pitsize.wgsl](src/shaders/basin/pitsize.wgsl) stores the square root of normalized radius in six bits, giving small bubbles finer size steps.

**Bursting.** Fast, disordered flow and sparse surrounding foam raise the chance that a cap loses its radius. The white speck can survive, move elsewhere and seed another cap. This makes a churning impact zone and a quiet patch look different even at similar particle densities.

#### How much does closing speed matter?

[The WebGPU regression test](test/basin.mjs) places 256 isolated pairs of equal caps 2.3 mm apart, runs one packing and merging pass, then reads back the radii. Here is one run. Speed is per cap, so the two approaching caps close the gap at twice the listed speed.

| Motion | Foam layers | Pairs merged out of 256 |
| --- | ---: | ---: |
| Stationary | 1 | 0 |
| Approaching at 6 cm/s each | 1 | 49 |
| Approaching at 24 cm/s each | 1 | 148 |
| Separating at 24 cm/s each | 1 | 0 |
| Approaching at 24 cm/s each | 0.05 | 0 |

The last two rows isolate the two checks that keep large bubbles local. Reversing the motion removes the squeeze. Keeping the speed but thinning the foam removes the support. The test checks these relationships because the exact merge counts depend on sampling.

### 5. What makes the film white and the caps clear?

Look at the two neighbouring bubbles just left of centre. Both images use the same paused frame. Only **Foam appearance** → **Foam around bubbles** changes.

| 0 · Without the extra film | 1 · Default |
| --- | --- |
| ![Two clear caps with a dark gap between them](docs/images/backing-off.jpg) | ![The same two caps joined by a fine white bridge around their bases](docs/images/backing-on.jpg) |

Packing keeps the caps apart. At close range that spacing can leave a large bubble looking isolated. The renderer fills the gap in three steps.

1. **Build the film.** [Picture.draw](src/basin/picture.ts) finds the front surface of the water. [specks.wgsl](src/shaders/basin/specks.wgsl) draws soft footprints for the fine foam and adds a white layer around each cap's base. Its strength ramps up with radius, reaching full strength at 3.6 mm. It fades toward the clear centre and out into the surrounding foam.
2. **Break up the white edge.** Within that layer, the shader scatters tiny pores in 1.25 mm cells anchored to the moving cap. Each pore has a bright rim and a softer centre. The pattern fades as the cells shrink from 3.5 pixels to one pixel on screen. Zooming out blends the pores into the film without leaving a field of dark dots.
3. **Light the dome.** [pits.wgsl](src/shaders/basin/pits.wgsl) intersects the viewing ray with a partly submerged sphere and stores its normal and rim radius. [basinfoam.wgsl](src/shaders/basin/basinfoam.wgsl) uses the projected upper silhouette to place a tapered highlight. A dimmer lower rim blends into the white layer. Try lowering **Upper highlight** while paused to see the shape of the film beneath it.

The broad patches still follow the simulated layer map. Underwater, [milk.wgsl](src/shaders/basin/milk.wgsl) uses the volume of submerged bubbles to give the water a cloudy appearance.

This is a particle model with an approximate film and a probabilistic rule for rupture. The renderer adds detail below the particle scale. The solver does not resolve the thickness of each liquid wall or track the gas pressure inside each bubble.

### 6. Reading the Clay view

![Beauty on the left and Clay on the right, revealing rounded bubble caps above a finely textured foam layer](docs/images/clay.png)

Pause with **Space**, press **2** and drag the divider across the band of foam near the centre. The dark circles in Beauty can look like holes. In Clay, the light falling across each dome reveals how far it rises above the surrounding film.

[Clay shading](src/shaders/basin/inspect.wgsl) removes reflections and transparency from the water. [The foam shader](src/shaders/basin/basinfoam.wgsl) uses the slope of the layer map to shade the film, adds fine texture from particle footprints and uses each cap’s own surface normals to light its dome.

With the frame still paused, adjust **Large bubble height**. Watch the shading change across the larger domes while their rims stay in place.

### 7. Reading the Particles view

![Beauty on the left and Particles on the right, with dense bands of mint foam particles floating above blue water particles](docs/images/beauty-particles.png)

Press **3** and follow the patch of foam across the divider. In Beauty, a white film connects the clear bubbles. In Particles, the same band contains hundreds of mint dots. Each dot represents a surface particle, including those carrying no visible cap.

[The particle shader](src/shaders/basin/grains.wgsl) draws blue dots for liquid water, mint for surface foam, pale blue for submerged bubbles and orange for spray. The displayed dot size comes from the grid spacing and view settings. It tells you little about the radius of a clear cap.

Pause and lower **Water particle size** to **0**. The blue liquid dots disappear, making it easier to spot submerged bubbles beneath gaps in the foam. The simulation stays on the same frame.

### 8. Reading the Mesh view

![Beauty on the left and Mesh on the right, with small bubble domes rising above the larger triangles of the water surface](docs/images/mesh.png)

Pause with **Space**, press **5** and drag the divider across a large bubble. Watch the highlight in Beauty give way to a curved outline in Mesh. Several small caps can fit inside a single water triangle because the water surface and the caps use different representations.

- **Water and fine foam.** [wireframe.wgsl](src/shaders/shared/wireframe.wgsl) splits each solver cell into six tetrahedra and computes the edges that marching tetrahedra would produce from the water density field. The grey foam layer reuses those edges.
- **Individual caps.** [The cap shader](src/shaders/basin/basinfoam.wgsl) projects a triangular pattern onto each curved dome. As a cap gets smaller on screen, the interior lines fade first, leaving the rim.

Both wireframes are drawn per pixel for inspection. The simulation stores the water field and bubble records, so counting triangles here cannot tell you how many particles formed the patch. Press **3** to inspect those particles directly.

## Parameter guide

Click the gear in the upper left to open **WebGPU Foam**. The names below match [panel.ts](src/basin/panel.ts). [Tank.updateSettings](src/basin/tank.ts) supplies the defaults and converts the units for the [shader controls](src/shaders/basin/foamcontrols.wgsl). The defaults listed here are those of Basin. Glass has the same settings, and [some start at other values](#same-settings-different-values) or are greyed out. Change formation, lifetime and growth during playback. Pause to compare appearance on identical particles.

### Foam on or off

**Foam**, the first setting, decides what happens to bubbles at the surface. Off, they burst soon after they get there, and in Basin no caps form. The water moves the same either way. It is on in Basin and off in Glass.

### Stream and light

| Control | Default | Range | What changes |
| --- | ---: | ---: | --- |
| Speed (×) | 1 | 0.1–1.5 | Simulated seconds per second. |
| Stream (×) | 1 | 0.3–1.6 | Cross-section of the stream. A thicker one fills the vessel sooner and splashes more. |
| Fill level (×) | 1 | 0.4–1.12 | How much water flows before the stream stops by itself. |
| Light | 1 | 0.2–2 | Brightness of the room and the sun. |
| Dispersion | 1 | 0–4 | Glass only. How far glass and water bend colours apart. |

### Foam formation

| Control | Default | Range | What changes |
| --- | ---: | ---: | --- |
| Air entrainment | 1 | 0–3 | Scales all new whitewater. At 0, existing particles continue moving and ageing. |
| Bubble size (×) | 1 | 0.5–2 | Size of new caps. Those that exist keep theirs. |
| Impact threshold | 1 | 0.25–3 | Higher values require a greater velocity drop for plunge and stir emission. The independent tumbling path remains active. |
| Turbulence foam | 1 | 0–5 | Scales the contribution from spin and compression. Raising it has little effect where the plunge already dominates. |
| Stir radius (cm) | 6 | 2–15 | Widens the water impulse from a right-drag. The resulting wave can generate foam beyond that radius. |
| Stir foam | 1 | 0–3 | Scales the extra emission from breaking waves near the pointer. At 0, stirring still moves water and can trigger ordinary entrainment. |

### Lifetime and motion

| Control | Default | Range | What changes |
| --- | ---: | ---: | --- |
| Surface life (×) | 1 | 0.05–4 | At 2, foam spends its surface life budget half as fast. Older trails extend farther downstream. |
| Underwater life (×) | 1 | 0.05–4 | Higher values let more submerged particles survive a long trip to the surface. |
| Rise speed (×) | 1 | 0–3 | Scales upward drift relative to the water. At 0, the current can still carry bubbles upward. |
| Foam spread | 1 | 0–3 | Scales small swirls that stretch patch edges. It does not change the emission rate. |

### Bubble growth

| Control | Default | Range | What changes |
| --- | ---: | ---: | --- |
| Min. foam density | 0.35 | 0.05–1.5 | Minimum local layers for a new cap. Raise it to keep thin fringes fine. |
| New bubbles | 1 | 0–3 | Scales seed attempts on existing fine foam. At 0, clear caps stop appearing from new seeds, while the white film can still form. |
| Merge rate | 1 | 0–10 | Scales the probability of an eligible pair merging. At 0, caps still appear and push apart. |
| Large bubble growth | 3.5 | 0–10 | Growth weighting starts at 1.4 mm radius and reaches its full setting at 2.4 mm. Values from 2.1 to 8 also ease resistance for larger, well-supported caps. |
| Gap (mm) | 0.65 | 0.2–1.5 | Target distance between rims. A wider gap excludes more seed locations and makes existing caps interact at greater distances. |

### Foam appearance

These controls affect the image. Changing them while paused does not advance the solver.

| Control | Default | Range | What changes |
| --- | ---: | ---: | --- |
| Foam & bubbles | 1 | 0–2 | Scales visible coverage and underwater cloudiness. Set to 0 to reveal the water beneath. |
| Film color | White | RGB | Tints the fine layer between caps. |
| Film brightness | 1 | 0–2 | Scales the light from the film without changing opacity. |
| Film opacity | 1 | 0–1.3 | Controls how much water shows through the film and caps. |
| Foam shadow | 0.2 | 0–1 | Darkens water near the foam. |
| Bubble color | White | RGB | Tints clear caps and fine rims. |
| Foam around bubbles | 1 | 0–2 | Builds up the visible cushion of fine foam around caps. |
| Large bubble height | 0.28 | 0.12–0.4 | Height as a fraction of diameter. At 0.28, a 10 mm wide large cap rises 2.8 mm above its rim. |
| Upper highlight | 1 | 0–2 | Brightness of the reflected upper arc. |
| Highlight width | 1 | 0.3–2 | Width of that arc. |
| Lower rim | 0.24 | 0–1 | Brightness where the lower edge meets the film. |
| Fine bubbles | 1 | 0–1.5 | Contrast of tiny bubble detail in the film. |

### Water and solver settings

The water solver changes the velocity and fill fields sampled by the foam shaders. A change in the current can affect both where air enters and where caps meet.

| Control | Default | Range | Effect |
| --- | ---: | --- | --- |
| Solver | APIC | PIC, APIC, FLIP | PIC damps motion. APIC preserves local rotation. FLIP carries more fine-scale motion forward. |
| APIC strength | 1 | 0–1 | Reduces the affine contribution toward PIC as it approaches zero. |
| FLIP damping | 18 | 0–60 | Mixes in more PIC damping as the value rises. |
| Pressure iterations | 20 / 25 / 30 / 36 / 42 | 10–60 | Defaults for lite / low / medium / high / ultra. Extra pressure sweeps reduce volume drift at greater GPU cost. |
| Wall drag | 2.5 | 0–8 | Slows water running along the steel, changing the speed at impact. |
| Water film drag | 10 | 0–30 | Slows thin sheets draining over steel. |
| Water color | White | RGB | Tints deeper water more strongly. |
| Transparency | 1 | 0–1 | Lower values obscure the bottom. |
| Reflections | 1 | 0–2 | Lower values reduce surface glare. |
| Water particle size | 0.45 | 0–1.5 | Particles view only. Set to 0 to isolate whitewater. |

## Experiments

Use **Reset settings** to restore the sliders. Press **R** to replay with the current values. For a fair comparison, set the controls before replaying and compare the same part of the stream.

| Question | Try it | Watch for |
| --- | --- | --- |
| Is white foam made entirely of large caps? | Set **New bubbles** to 0 and replay. | Fine foam still accumulates. Look for the loss of the larger clear openings. |
| What does foam need? | Turn **Foam** off and replay. Then try it on in **Glass**. | The same plunge traps the same air. Only what happens at the surface decides whether foam forms. |
| Does contact guarantee growth? | Replay with **Merge rate** at 0, then 1. Keep **New bubbles** at 1. | The first run still has small caps. Look downstream for a wider range of sizes in the second. |
| Where do larger caps survive? | Compare **Large bubble growth** at 1 and 8. | Inspect the centre of a broad patch and a narrow strand. The support test still restricts the strand. |
| Can a patch survive without fresh air? | Let foam build, then set **Air entrainment** to 0. Pause and toggle **Foam & bubbles** between 0 and 1. | Stopping births leaves a drifting population. Hiding it changes the picture immediately and reversibly. |

## GPU implementation

[Tank.step](src/basin/tank.ts) transfers liquid particle velocities to the grid, applies forces, solves pressure and transfers velocity back to the particles. The foam uses these results in a separate set of compute passes.

```text
trapAir → countWhitewater → foamLayers → foamBlur → foamPotential → moveWhitewater
    then twice per foam step
claimSpots → packBubbles → mergeBubbles
```

Glass moves its bubbles with every step of the water. The first two passes run only with **Foam** on.

```text
fizzCells → packFizz → moveFizz → pairFizz → mergeFizz
```

- **Time.** In Basin, foam steps at 120 Hz of simulation time. High and ultra run the liquid at 240 Hz. Lite, low and medium run it at 120 Hz. Blocks of 256 foam and submerged particles alternate full updates with simple drift. Full updates account for two steps of ageing.
- **Storage.** In Basin, a circular buffer holds 262,144 whitewater records of 32 bytes each, or 8 MiB. New births can overwrite older records when the head wraps. The quality-dependent `maxWhitewater` scales birth and layer calculations separately from the physical slot count.
- **Geometry.** The layer map is a top-down approximation. Different heights can contribute to the same density cell. The cap contact pass adds a vertical separation test and retains only the largest candidate per 2 mm cell.
- **Live counts.** [The particle counter](src/basin/census.ts) reads just 12 bytes from the GPU per sample. It subtracts free slots from water capacity and reads the foam and spray instance counts from the draw arguments. The foam total includes submerged bubbles. The tiny pores in the comparison above are shader detail, so changing **Foam around bubbles** leaves the count unchanged.
- **Verification.** [The WebGPU tests](test/basin.mjs) seed pairs directly into GPU buffers, vary closing speed, separation and support, then read back the encoded radii. They check that stationary, separating and poorly supported pairs stay separate and that equal-size mergers follow the cubic volume rule. [The tests of the glass](test/glass.mjs) check that a merger keeps the gas of both bubbles and that foam bubbles make room for each other. Both suites check that far more bubbles stay at the surface with **Foam** on than off.

## Run locally

Use Node.js 24 and a WebGPU-capable browser.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite and press **Play**. The demo starts paused.

- Open **WebGPU Foam** with the gear in the upper left. The upper right shows the live total and rounded counts for water, foam and bubbles, and spray. Each particle counts once, even when hidden in the current view.
- Press Play to follow the water automatically. Click or tap the scene to take control of the camera. Replay restores the automatic camera.
- Scroll during playback to take control and zoom toward the pointer. Drag to pan, Shift-drag to orbit, and right-drag to stir.
- Press **Space** to pause or resume, **R** to replay and **T** to toggle the tap.
- Keys 1 through 5 switch between Beauty, Clay, Particles, Wetness and Mesh. Glass has the first three. Drag the divider to compare a view with Beauty. Double-click the divider to center it.
- Choose **Detail** to change the simulation grid and reload. **Resolution** changes rendering sharpness while keeping the same particles. Neither changes by itself: on a busy GPU the water moves in slow motion and the picture stays as sharp. Phones start with Lite and 50%. Use `?detail=high` for the quality shown in the screenshots. Add `&solver=flip` or `&view=particles` to start with a different solver or view.

## Build and test

Run `npm run build` to produce the static site in `dist/` and `npm run preview` to serve it locally. Use HTTPS when hosting it outside localhost.

Each push to `main` runs the [GitHub Pages workflow](.github/workflows/pages.yml), which builds the app with Node.js 24 and publishes `dist/` to [the live demo](https://jeantimex.github.io/foam/).

Run `npm test` for the WebGPU regression tests. Set the `CHROME` environment variable to your Chrome or Chromium executable if it is installed outside the standard locations.

## Credits

By [Yong Su](https://github.com/jeantimex). Extracted from [Intertidal](https://github.com/jeantimex/Intertidal). See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).

This project uses the same chute and basin setup as Ryan King Art’s [Realistic Blender Fluid Simulation](https://ryankingart.gumroad.com/l/fluid-sim?layout=profile).

The environment uses Brown Photostudio 02 by Sergej Majboroda and Black Walnut Veneer 02 by Jenelle van Heerden, both from Poly Haven under CC0.
