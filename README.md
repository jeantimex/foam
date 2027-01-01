# Foam

Water, foam and soap bubbles, simulated in real time in the browser with WebGPU.

**[Open the live demo](https://jeantimex.github.io/foam/)** · [Run locally](#run-locally)

There are three scenes. Switch between them under **Scene** in the settings, behind the gear. Each starts when you press **Play**.

Under **Detail**, choose Lite, Low, Medium, High or Ultra. Phones start at Lite and computers at Medium. Changing detail reloads the scene. You can also set it in the URL with `?detail=lite` or `?details=lite`.

## Basin

[![A stream falls into the steel basin beside a ribbon of foam](docs/images/hero.png)](docs/basin.md)

A stream plunges into a steel basin. It drags air under, which gathers as white foam, and clear bubbles grow in it.

**[Open the scene](https://jeantimex.github.io/foam/) · [Read more](docs/basin.md)**: how foam forms, step by step, and what every setting does

## Glass

[![A stream falls into a half-full glass that stands on dark boards](docs/images/glass/glass.jpg)](docs/glass.md)

Water pours into a tall glass in slow motion. Fine bubbles are dragged under, drift with the currents and rise. It uses the same water solver as Basin.

**[Open the scene](https://jeantimex.github.io/foam/glass.html) · [Read more](docs/glass.md)**: why the bubbles stay small, and the settings in pictures

## Bubble

[![Two soap bubbles share a wall in the steel basin, in front of a tap](docs/images/bubble/bubble.jpg)](docs/bubble.md)

Soap bubbles float on the water, share a wall and become one. Drag them, poke them, or double-click to pop them.

**[Open the scene](https://jeantimex.github.io/foam/bubble.html) · [Read more](docs/bubble.md)**: controls, and how the films move and get their colours

## More

- [Basin and Glass compared](docs/basin-and-glass.md): what they share, and settings for the result you want
- [Water Tap](docs/basin.md#water-tap-a-scene-in-progress): an unfinished scene

## Run locally

Use Node.js 24 and a WebGPU-capable browser.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite and press **Play**.

## Build and test

Run `npm run build` to produce the static site in `dist/` and `npm run preview` to serve it locally. Use HTTPS when hosting it outside localhost.

Each push to `main` runs the [GitHub Pages workflow](.github/workflows/pages.yml), which builds the app with Node.js 24 and publishes `dist/` to [the live demo](https://jeantimex.github.io/foam/).

Run `npm test` for the WebGPU regression tests. Set the `CHROME` environment variable to your Chrome or Chromium executable if it is installed outside the standard locations.

## Credits

By [Yong Su](https://github.com/jeantimex). Extracted from [Intertidal](https://github.com/jeantimex/Intertidal). See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).

Two of the scenes are inspired by the Houdini work of [Jacktone Okore](https://x.com/j7369): Bubble by [Surface Tension](https://x.com/j7369/status/2137579335695601864), and Glass by [this pouring glass](https://x.com/j7369/status/1729418306312876260).

This project uses the same chute and basin setup as Ryan King Art’s [Realistic Blender Fluid Simulation](https://ryankingart.gumroad.com/l/fluid-sim?layout=profile).

The environment uses Brown Photostudio 02 by Sergej Majboroda and Black Walnut Veneer 02 by Jenelle van Heerden, both from Poly Haven under CC0.
