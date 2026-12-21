# Nodal

Parametric modeling and structural analysis in your browser. Free and open source, with nothing to install and no account.

**[Open Nodal](https://hse95.github.io/nodal/)**

[![Nodal: a parametric portal frame building with bending moment diagrams](docs/media/hero.png)](https://hse95.github.io/nodal/)

Place components on a canvas, wire them together, and drag a slider: the geometry, the structural model and the results update together.

> [!IMPORTANT]
> Nodal is for exploration, teaching and early-stage design. Check every result independently before using it for real design.

## What it does

- **Model**: 290+ components for geometry, data trees, meshes, form-finding, optimization and scripting.
- **Analyze**: frames, trusses, cables, springs and shells. Linear, second-order, buckling, modal, geometrically nonlinear, pushover, response spectrum and time history.
- **Check**: 42 benchmarks against closed-form and published solutions, run in the app and in every test.
- **Share**: a link that carries the model, an embed mode for course pages, and offline use as an installed app.
- **AI Assistant** (optional): describe a structure, or attach a photo or a hand sketch, and it builds the components, with Claude (your own Anthropic API key) or with Gemini Nano, free on your computer in desktop Chrome. Results always come from Nodal's solver.

## AI Assistant

The AI Assistant builds a model from typed text, a photo or a handwritten sketch, using ordinary components you can read and change. Try it with these sketches: [a beam](docs/demo/sketch-beam.png) and [a two-storey frame](docs/demo/sketch-frame.png).

- **Claude**, with your own Anthropic API key from [console.anthropic.com](https://console.anthropic.com), builds anything Nodal can model. Usage is billed to your Anthropic account.
- **Gemini Nano**, the small model built into desktop Chrome, is free and needs no key. Chrome downloads it once (about 4 GB, with 22 GB of free disk space needed) and it runs on your computer, so nothing leaves it. It is slower and simpler: it reads a beam, cantilever, continuous beam, truss or plane frame from your message or sketch, Nodal builds and solves it at once and shows what was read and assumed in a table, and you fix anything by typing a change ("the right support is a roller").
- **Autosave** keeps your work and the conversation in the browser.

AI can make mistakes. Check the model and the results before you use them. Details: [user guide](docs/user-guide.md#ai-assistant-optional).

## Recent versions

**0.11.0**: with Gemini Nano, the model is built at once and shown in a table, and follow-up messages change it. Chat replies show tables and typeset formulas.

**0.10.0**: Gemini Nano as a free AI model that runs on your computer, and clearer instructions for Claude, with every component listed by category.

**0.9.0**: components show their icon and the full names of their inputs and outputs (View → Components on the canvas), no overlapping components in any example, and a minimap you can drag.

**0.8.0**: autosave with restore and undo, and a clearer "AI Assistant" label. The OpenRouter sign-in tried in 0.7 is removed: its free models were not reliable.

**0.6.0**: a WebAssembly solver (about 12 times faster on a 50,000-DOF 3D frame), large-displacement 3D frames, springs and point masses, pushover with plastic hinges, response spectrum and time history.

| Pushover | Time history |
|---|---|
| [![Plastic hinges forming on a two-storey frame](docs/media/pushover.gif)](docs/media/pushover.gif) | [![A three-storey frame swaying under a ground acceleration record](docs/media/seismic.gif)](docs/media/seismic.gif) |

Full list: [CHANGELOG](CHANGELOG.md).

## Verification

All 42 benchmarks pass. Each shows the reference value, the computed value, the error and the tolerance in the app's Verification panel and in the [verification report](docs/verification-report.md). A second, independent solver cross-checks the main one on random frames and trusses in every test run.

## Limits

- **Not a design program.** Code checks (AISC 360, ACI 318, ASCE 7 combinations) cover single members only. The utilization on the model is a simplified stress ratio.
- **Nonlinear analysis is limited.** Frames follow large displacements with small strains, and shells stay linear. Pushover is nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation. Response spectrum and time history results are not a code-compliant seismic design check.
- **Not a CAD kernel.** No trimmed surfaces, STEP or IGES.
- **Size.** About 50,000 degrees of freedom solve in 1 to 3 s. In Chrome the WebAssembly solver reaches about 800,000 degrees of freedom (4 GB memory limit); larger models use a slower fallback.

Details: [theory manual](docs/theory-manual.md#13-known-limitations).

## Privacy

Projects are saved as `.nodal` files and in your browser's storage. Visits are counted with [GoatCounter](https://www.goatcounter.com/help/privacy), with no cookies and no personal data; it records the page, browser, screen size, country and referring site; your models never leave your computer. The optional AI Assistant sends your messages, images and the current model straight from your browser to Anthropic, with your own key, only when you use Claude; with Gemini Nano everything stays on your computer. Nodal has no server. Keys are never stored in projects, links or the autosave.

## Run it yourself

```bash
git clone https://github.com/hse95/nodal.git
cd nodal
npm install
npm run dev        # development server
npm test           # unit tests and all 42 benchmarks
npm run test:ui    # browser tests
```

## Documentation

[User guide](docs/user-guide.md) · [Theory manual](docs/theory-manual.md) · [Verification report](docs/verification-report.md) · [Component reference](docs/component-reference.md) · [Guide for Grasshopper users](docs/grasshopper.md)

## Credits

Built by Sam Smith at K-State (email me for feedback: samsmith@ksu.edu)

Uses [Solid](https://www.solidjs.com/), [Three.js](https://threejs.org/), [Manifold](https://github.com/elalish/manifold) and [rhino3dm](https://github.com/mcneel/rhino3dm); see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). [MIT license](LICENSE).
