# Glass

[← All scenes](../README.md) · [Open the scene](https://jeantimex.github.io/foam/glass.html) · [Compare with Basin](basin-and-glass.md)

![A tall glass on walnut boards fills with water. A stream splashes, drags in fine bubbles and ends, and the bubbles rise](images/glass/pour.webp)

Open the scene and press Play. Water pours into a tall glass with a heavy foot, in slow motion. The same liquid solver fills it, and everything is ten times as large as in life, which makes water move about three times slower. A stream drags fine bubbles under. They follow the currents, rise and gather at the waterline.

![A stream falls into a half-full glass that stands on dark boards and mirrors a window in its thick foot](images/glass/glass.jpg)

- [fizz.wgsl](../src/shaders/glass/fizz.wgsl) creates bubbles where fast water plunges into slower water, carries them and lets them burst. [fizzmerge.wgsl](../src/shaders/glass/fizzmerge.wgsl) joins those that touch, and with **Foam** on, [fizzpack.wgsl](../src/shaders/glass/fizzpack.wgsl) makes them give way to each other.
- The rules for all this are shared with Basin ([bubbles.wgsl](../src/shaders/shared/bubbles.wgsl)). [glassrules.wgsl](../src/shaders/glass/glassrules.wgsl) holds the numbers of the glass.
- [glassview.wgsl](../src/shaders/glass/glassview.wgsl) follows each ray through air, glass and water with refraction, Fresnel reflection, total internal reflection and dispersion. A partly mirrored ray shows the room directly, and only totally reflected light is followed further. After several total reflections it fades to the mean light of the room, because a single ray would show as noise.
- The room, the sun and the walnut boards are those of Basin ([surroundings.wgsl](../src/shaders/basin/surroundings.wgsl), [boards.wgsl](../src/shaders/basin/boards.wgsl)). The boards are enlarged four times, and the room is turned so that its window stands to the left.

Press **T** to turn the stream on or off, **R** to start again, and drag with the right button to stir.

## Look behind the picture

| Clay | Particles |
| --- | --- |
| ![Beauty on the left. On the right the same water as grey clay, with pale bubbles inside](images/glass/view-clay.jpg) | ![Beauty on the left. On the right thousands of blue dots for the water and mint discs for the bubbles](images/glass/view-particles.jpg) |

Choose a view in the settings, or press **1** for Beauty, **2** for Clay and **3** for Particles. Drag the divider to compare it with Beauty.

- **Clay** shows the shape of the water without reflections and without bending any light. Bubbles are pale balls that fade with the depth of water in front of them. Things appear in other places than in Beauty, because there the glass and the water work like a lens.
- **Particles** shows what the solver moves: blue dots for the water and mint discs for the bubbles, which have their real size unless that is too small to see. Bubbles are drawn in front of the water, which would hide them otherwise. Set **Water particle size** to 0 to see the bubbles alone ([glassgrains.wgsl](../src/shaders/glass/glassgrains.wgsl)).

## Why are there only little bubbles?

![Close view of the glass: hundreds of separate, tiny bubbles below the churning surface](images/glass/bubbles.jpg)

Basin grows large caps and white foam. The glass shows only fine, separate bubbles, as a glass of clean water does. In life there are three reasons:

1. **The plunge breaks air up.** Where the stream dives in, the water shears strongly and tears trapped air into small pieces.
2. **Large bubbles do not stay.** They rise quickly and are gone within a moment. Small ones rise so slowly that the currents carry them all through the glass, so these are the ones you see.
3. **Clean water makes no foam.** Soap, protein or dirt keeps the thin film around a bubble from draining. Without them a bubble bursts soon after it reaches the surface, before caps can crowd together, merge and grow.

The scene builds in a part of this instead of deriving it. Bubbles are born with a radius of 1.7–4.2 mm, which is 0.17–0.42 mm in a glass of real size, and most are near the lower end. At the surface they burst within seconds, because **Foam** is off. The solver does not simulate air, so a large pocket under the splash simply closes. Basin assumes water that holds foam: its bubbles gather in dense patches, support each other and merge ([how foam forms](basin.md#how-foam-forms)).

Bubbles in the glass can merge too. When two touch, they may become one that holds the gas of both, and it rises faster ([fizzmerge.wgsl](../src/shaders/glass/fizzmerge.wgsl)). Nothing pulls them together, and there are only about two thousand in the whole glass, so they seldom meet and most stay tiny. **Merge rate** sets how readily they join when they do.

## Turn foam on

| **Foam** off (default) | **Foam** on |
| --- | --- |
| ![Clear surface with a few bubbles below it](images/glass/foam-off.jpg) | ![White bubbles crowd along the edge of the water](images/glass/foam-on.jpg) |

Both pictures show the glass after 8 seconds, with every other setting at its default. With foam on, four things change at the surface:

- Bubbles age far more slowly. **Surface life** scales this.
- They come to rest at the surface and push each other apart where they overlap. Large ones hardly move, and small ones give way.
- Those that nearly touch are drawn together a little, so they gather in clusters, most of them along the wall.
- They merge more rarely than under water, because the walls between bubbles in foam last.

Bubbles that stand above the water are drawn as thin white films. Raise **Air entrainment** for more foam.

## Settings of the glass

Each row changes one setting and leaves the others at their defaults.

| Setting | Low | Default | High | What changes |
| --- | --- | --- | --- | --- |
| **Stream (×)**<br>0.3–1.6 | ![Thin stream, little water](images/glass/stream-low.jpg)<br>0.4 | ![Default stream](images/glass/default.jpg)<br>1 | ![Thick stream, nearly full glass](images/glass/stream-high.jpg)<br>1.6 | Cross-section of the stream. All three pictures are taken after 3 seconds. A thicker stream fills the glass sooner and splashes higher. |
| **Fill level (×)**<br>0.4–1.12 | ![Glass filled less than half](images/glass/fill-low.jpg)<br>0.53 | ![Glass filled to the default height](images/glass/settled.jpg)<br>1 | ![Glass filled almost to the rim](images/glass/fill-high.jpg)<br>1.12 | Height of the water at rest at which the stream stops. At 1 it stands 21 cm below the rim of the enlarged glass, which is 2 cm in life. |
| **Air entrainment**<br>0–3 | ![Splash without bubbles](images/glass/bubbles-low.jpg)<br>0 | ![Default number of bubbles](images/glass/default.jpg)<br>1 | ![Dense cloud of bubbles](images/glass/bubbles-high.jpg)<br>2 | How readily air is dragged under. At 0 the water stays clear. |
| **Bubble size (×)**<br>0.5–2 | ![Very fine bubbles](images/glass/size-low.jpg)<br>0.5 | ![Default bubbles](images/glass/default.jpg)<br>1 | ![Bubbles of twice the size](images/glass/size-high.jpg)<br>2 | Radius of bubbles born from now on. Larger ones also rise faster. |
| **Merge rate**<br>0–10 | ![Only tiny bubbles](images/glass/merging-low.jpg)<br>0 | ![Tiny bubbles and a few larger ones](images/glass/merging-default.jpg)<br>1 | ![Fewer bubbles, and more large ones](images/glass/merging-high.jpg)<br>10 | How readily bubbles that touch become one. At 0 they all keep the size they were born with. |
| **Rise speed (×)**<br>0–3 | ![Many bubbles still hang in the water](images/glass/rise-low.jpg)<br>0.2 | ![Some bubbles are left](images/glass/rise-default.jpg)<br>1 | ![Hardly any bubbles are left](images/glass/rise-high.jpg)<br>3 | How fast bubbles rise through the water. The pictures show the end of the stream: slow bubbles still hang in the water, and fast ones have left. |
| **Dispersion**<br>0–4 | ![Foot of the glass without coloured edges](images/glass/dispersion-low.jpg)<br>0 | ![Foot of the glass with faint coloured edges](images/glass/dispersion-default.jpg)<br>1 | ![Foot of the glass with wide rainbows](images/glass/dispersion-high.jpg)<br>4 | How far glass and water bend colours apart. Look at the edges in the foot. |
| **Light**<br>0.2–2 | ![Dark scene](images/glass/light-low.jpg)<br>0.4 | ![Default light](images/glass/default.jpg)<br>1 | ![Bright scene](images/glass/light-high.jpg)<br>1.8 | Brightness of the room and the sun. |

The panel has more settings, the same as in Basin ([parameter guide](basin.md#parameter-guide)). **Speed** (0.1–1.5, default 1) changes the pace of time, **Upper highlight** the points of light on the bubbles, and **Water color** and **Transparency** turn water into a coloured drink. **Detail** sets the grid and the number of particles, and reloads the scene. **Resolution** sets the sharpness of the picture. The pictures use High.
