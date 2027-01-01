# Basin and Glass compared

[← All scenes](../README.md) · [Basin](basin.md) · [Glass](glass.md)

Both scenes use the same water solver, and in both, air enters where fast water plunges into slower water. They also share the rules for bubbles in [bubbles.wgsl](../src/shaders/shared/bubbles.wgsl): how water traps air, how fast a bubble rises, when two become one, and how they make room for each other. Each scene gives these rules its own numbers: [basinrules.wgsl](../src/shaders/basin/basinrules.wgsl) and [glassrules.wgsl](../src/shaders/glass/glassrules.wgsl).

Two things stay separate. Each scene stores and draws bubbles in its own way: Basin has far too many to draw one by one, so it shows a white film with clear caps in it, while Glass draws every bubble. And each has its own code for how foam drifts, holds together and ages at the surface.

| | Basin | Glass |
| --- | --- | --- |
| **Stands for** | Water that holds foam (**Foam** on) | Clean water (**Foam** off) |
| **What you look at** | The surface, from above | The water, from the side |
| **Bubbles start as** | Fine white foam. Where it is dense, clear caps of 1–1.4 mm radius open in it | Single bubbles of 1.7–4.2 mm radius, in a scene ten times as large as life |
| **At the surface** | They crowd into patches that hold together and shelter the caps in them | Each floats alone and bursts within seconds. With **Foam** on, they push each other apart, cling together and last |
| **Merging needs** | Contact, dense foam around the pair, and a current that presses them together | Contact, and some luck |
| **Largest radius** | 8.5 mm | 14 mm by merging |
| **Code** | [plunge.wgsl](../src/shaders/basin/plunge.wgsl), [packing.wgsl](../src/shaders/basin/packing.wgsl), [diffuse.wgsl](../src/shaders/whitewater/diffuse.wgsl) | [fizz.wgsl](../src/shaders/glass/fizz.wgsl), [fizzmerge.wgsl](../src/shaders/glass/fizzmerge.wgsl), [fizzpack.wgsl](../src/shaders/glass/fizzpack.wgsl) |

## Same settings, different values

Both scenes have the same settings in the same order ([panel.ts](../src/basin/panel.ts)). Many start at the same number. These do not:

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

## Settings for the result you want

Each row lists every setting that differs from the defaults. To repeat one, set the values, then press **R**. The pictures use High detail and show Basin after 14 seconds and Glass after 4.2 seconds, unless noted. Basin is seen from closer than its own camera shows it.

| Goal | Basin | Glass | Why it works |
| --- | --- | --- | --- |
| **Defaults** | ![White foam patches with clear caps of many sizes](images/compare/basin-default.jpg) | ![Many tiny separate bubbles in the glass](images/compare/glass-default.jpg) | The same kind of plunge gives a foam raft in one scene and loose bubbles in the other, because **Foam** is on in Basin and off in Glass. |
| **Clear water** | ![Clear pool without foam](images/compare/basin-clear.jpg)<br>Air entrainment 0 | ![Clear water without bubbles](images/compare/glass-clear.jpg)<br>Air entrainment 0 | No air enters. The water moves exactly as before, because bubbles do not push it in either scene. |
| **Only fine bubbles** | ![White foam without clear caps](images/compare/basin-fine.jpg)<br>New bubbles 0 | ![Fine mist of very small bubbles](images/compare/glass-fine.jpg)<br>Bubble size 0.5, Merge rate 0 | In Basin the large bubbles are caps that open in the foam, so stop new caps and the white film stays. In Glass the size at birth decides, and without merging nothing grows. |
| **Larger bubbles** | ![Foam with large clear caps](images/compare/basin-large.jpg)<br>Merge rate 3, Large bubble growth 8 | ![Fewer bubbles, some of them large](images/compare/glass-large.jpg)<br>Bubble size 1.5, Merge rate 10 | Basin's foam keeps caps pressed together, so a higher merge rate has much to work on. In Glass bubbles seldom meet. Merging alone changes few of them, so start with larger ones. |
| **Bubbles that stay longer** | Default after 20 s<br>![Thin remains of foam](images/compare/basin-default-late.jpg)<br>Surface life 4, Underwater life 4<br>![Broad foam patches remain](images/compare/basin-lasting-late.jpg) | Default after 6.5 s<br>![Few bubbles are left](images/compare/glass-default-late.jpg)<br>Rise speed 0.2<br>![More bubbles still hang in the water](images/compare/glass-lasting-late.jpg) | Basin's foam ends by ageing, so give it more life. Bubbles in Glass do not age under water. They end at the surface, so make them arrive later. |
| **Foam the other way round** | ![Pool without foam](images/compare/basin-other.jpg)<br>Foam off | After 8 s<br>![White bubbles crowd along the edge of the water in the glass](images/compare/glass-other.jpg)<br>Foam on | Without foam, bubbles burst when they reach the surface. With it they stay, and neighbours hold them. In the glass they gather along part of the wall. Raise **Air entrainment** for more. |

## When no setting is enough

- **A thick head of foam**, as on beer, needs far more bubbles than the glass has room for (16,384 at High), and gas that keeps coming out of the liquid. **Foam** gives a thin layer.
- **Other rules for bubbles** in one scene, such as how hard water must plunge to trap air, are the numbers in its rules file.
- **Other sizes at birth** in Glass are set by `SMALLEST` and `LARGEST` in [fizz.wgsl](../src/shaders/glass/fizz.wgsl). **Bubble size** scales both.
- **A higher limit for growth** is `rules.limit` in [glassrules.wgsl](../src/shaders/glass/glassrules.wgsl). In Basin a cap must also have dense foam around it ([how a visible bubble grows](basin.md#4-how-a-visible-bubble-grows)).
