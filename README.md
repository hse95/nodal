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
- **AI Assistant** (optional): describe a structure, or attach a photo or a hand sketch, and it builds the components. Results always come from Nodal's solver.

## AI Assistant

The AI Assistant builds a model from typed text, a photo or a handwritten sketch, using ordinary components you can read and change. Try it with these sketches: [a beam](docs/demo/sketch-beam.png) and [a two-storey frame](docs/demo/sketch-frame.png).

- **Sign in with OpenRouter** (the default): no key to copy. Sign in there (a Google account works) and come back to your work. Usage is billed to your own OpenRouter account.
- **Or use your own Anthropic API key.**
- **Free or paid models.** Free models on OpenRouter allow 50 requests a day (1,000 a day after a one-time $10 credit purchase). Paid models need credit on your OpenRouter account.
- **Model policy.** Only models from American labs (Anthropic, OpenAI, Google, xAI, NVIDIA, Meta) that accept images can be chosen; this is enforced in the code.
- **Autosave** keeps your work in the browser, so nothing is lost when the sign-in leaves the page.

AI can make mistakes. Check the model and the results before you use them. Details: [user guide](docs/user-guide.md#ai-assistant-optional).

## Recent versions

**0.7.1–0.7.2**: models that are down are marked; errors give OpenRouter's reason and tell your daily limit from a busy free-model provider.

**0.7.0**: sign-in with OpenRouter for the AI Assistant, American image-reading models only, autosave with restore and undo, a clearer "AI Assistant" label.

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

Projects are saved as `.nodal` files and in your browser's storage. Visits are counted with [GoatCounter](https://www.goatcounter.com/help/privacy), with no cookies and no personal data; it records the page, browser, screen size, country and referring site; your models never leave your computer. The optional AI Assistant sends your messages, images and the current model straight from your browser to the provider you choose (OpenRouter or Anthropic), only when you use it; Nodal has no server. Opening it with OpenRouter selected loads OpenRouter's public model list and which models are answering (no key, nothing about you). Keys are never stored in projects, links or the autosave.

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
