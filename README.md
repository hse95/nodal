# Nodal

Parametric modeling and structural analysis in your browser. Free and open source, with nothing to install and no account.

**[Open Nodal](https://hse95.github.io/nodal/)**

[![Nodal: a parametric portal frame building with bending moment diagrams](docs/media/hero.png)](https://hse95.github.io/nodal/)

Place components on a canvas, wire them together, and drag a slider: the geometry, the structural model and the results update together.

> [!IMPORTANT]
> Nodal is for exploration, teaching and early-stage design. Check every result independently before using it for real design. It does not replace the judgment of a licensed engineer.

## AI Assistant: from a sketch to a solved model

Describe a structure, or attach a hand sketch or a photo of a problem. The assistant builds the model from ordinary components that you can read and change, and every result comes from Nodal's solver. It is optional: everything else in Nodal works without it.

There are three ways to use it. If you are not sure, start with the first.

| | **1. Connect to Claude** | **2. Claude with an API key** | **3. Gemini Nano** |
|---|---|---|---|
| Cost | Free with any Claude account | Billed by Anthropic for what you use | Free |
| You need | A Claude account, also a free one | A key from the [Claude Console](https://platform.claude.com/settings/keys) | Desktop Chrome, a strong enough computer |
| You type in | Claude | Nodal | Nodal |
| It builds | Almost anything in Nodal | Almost anything in Nodal | Simple 2D beams, trusses and frames |

### 1. Connect to Claude

Ask Claude, and it builds and solves the model in the Nodal tab you have open. No key and nothing to install.

1. In Nodal, open **AI Assistant** and click **Connect to Claude**. Claude opens with everything filled in.
2. Confirm in Claude with **Add**, then **Connect**.
3. Click **Allow** on the Nodal page that opens. You do this once.

Then keep Nodal open and ask, for example: *In Nodal, build a portal frame 8 m wide and 4 m high with fixed bases and 15 kN sideways at the eave.* You see every change, and one click undoes it. To keep Claude beside Nodal, use Chrome's split view or the Claude for Chrome side panel; the app shows how, and **Help → Take the tour** goes through the whole setup. Claude's requests and Nodal's answers, the model included, pass through a small [relay](relay/README.md) that stores no models. Details and help: [user guide](docs/user-guide.md#1-connect-to-claude).

### 2. Claude with an API key

[![Claude reads a hand sketch of a two-storey frame, builds it from components, runs the analysis and reports the moments and reactions](docs/media/ai-claude.gif)](docs/media/ai-claude.gif)

- Builds almost anything Nodal can model: 2D and 3D frames, trusses, cables, shells, loads, analyses and result views. It reads hand sketches, photos and textbook figures, states its assumptions, and quotes numbers only from the solver.
- Above, it read [this sketch](docs/demo/sketch-frame.png), built the frame from 25 components, ran the analysis and checked equilibrium, in about 45 s.
- Needs an Anthropic API key from the [Claude Console](https://platform.claude.com/settings/keys); the tour in the app shows the steps. Usage is billed to your Anthropic account. The key stays in your browser and is sent only to Anthropic.

### 3. Gemini Nano

[![Gemini Nano reads a hand sketch of a beam; Nodal builds and solves it, and a typed change makes the right end fixed](docs/media/ai-nano.gif)](docs/media/ai-nano.gif)

- The small model built into desktop Chrome: no key, no account, and nothing leaves your computer. Chrome downloads it once (about 4 GB; 22 GB of free disk space needed).
- Reads a simple beam, cantilever, continuous beam, plane truss or plane frame from your message or sketch. Nodal builds and solves it at once and shows what was read and assumed in a table. Type a change ("the right end is fixed") to fix anything. Feet and kips are converted to meters and kN.
- Limits:
  - Only those five kinds of structure, in 2D. Anything else needs Claude.
  - It often misreads sketches. On 24 random hand sketches kept aside for testing, it was fully right 16 times in 48 tries: cantilevers 7 of 10, simple beams 5 of 14, frames 2 of 10, trusses 0 of 8. It cannot count truss panels and often misses a roller. Always check the table.
  - Speed depends on your computer: about 4 s per sketch on an RTX 3080 Ti. Desktop Chrome 148 or later only.

Both animations replay the models' real answers, recorded through Nodal and sped up. Try your own: [a beam](docs/demo/sketch-beam-point-load.jpg), [a cantilever in feet and kips](docs/demo/sketch-cantilever-ft.jpg), [a two-storey frame](docs/demo/sketch-frame.png). AI can make mistakes: check the model and the results before you use them. Details: [user guide](docs/user-guide.md#ai-assistant-optional) and [Gemini Nano test results](tools/on-device-eval/RESULTS.md).

## On your phone

[![Nodal on an iPhone: starting a structure, a sentence read into a cantilever, the solved model with its sliders, and the graph](docs/media/phone.png)](https://hse95.github.io/nodal/)

Open [Nodal](https://hse95.github.io/nodal/) in Safari and add it to the Home Screen (the steps are under **More**): it then opens full screen, like an app, and works without a connection. Change a structure with large sliders, build one from a few numbers or a typed sentence, and read the forces. Sketches and photos need Claude. The full canvas is easier to use on a computer; a link carries a model from one to the other.

## What it does

- **Model**: 350 components for geometry, data trees, meshes, structures, form-finding, optimization and scripting.
- **Analyze**: frames, trusses, cables, springs, shells and solids. Linear, second-order, buckling, modal, large displacements, pushover, response spectrum, time history, influence lines, and construction stages with creep.
- **Buildings**: rigid floors, ASCE 7 seismic and wind loads, story drift.
- **Bridges**: AASHTO HL-93 moving loads and prestressing tendons.
- **Design**: steel members by AISC 360-22 with the direct analysis method, concrete beams and columns by ACI 318-19.
- **Research and teaching**: yielding members with fiber sections, dampers and isolators, in cyclic and time history analysis.
- **Report**: a calculation report as a PDF, with the model, loads, results, diagrams and every step of the code checks.
- **Share**: a link that carries the model, an embed mode for course pages, and offline use as an installed app.
- **AI Assistant** (optional): see [above](#ai-assistant-from-a-sketch-to-a-solved-model). Autosave keeps your work and the conversation in the browser.

## Recent versions

**0.17.1**: a tour that lets you choose an AI and sets it up with you click by click, and help to keep Claude beside Nodal.

**0.17.0**: Connect to Claude. Use the Claude account you already have, also a free one, to build and solve models in the open Nodal tab, without an API key.

**0.16.2**: a ribbon that stays still; resting on a group opens a panel with its full names.

**0.16.1**: supports always stand straight and reactions are drawn as X, Y and Z components.

**0.16.0**: buildings, steel and concrete member design, moving loads and prestress, yielding members with dampers and isolators, solids, construction stages with creep, a new ribbon and tour, and corrections to second-order results ([known issues](docs/known-issues.md)).

**0.15.0**: a calculation report as a PDF, influence lines, and a fix for reactions at supports in rotated axes.

**0.14.0**: an interface for phones that can be added to the Home Screen as an app, a free reader that builds models from typed sentences on a phone without AI, and Claude Opus 5.6 and Sonnet 5.6.

**0.13.0**: a clearer interface: slimmer controls over the 3D view, component names in the ribbon, redrawn icons, a start screen, and a layout that works on a phone.

**0.12.0**: Gemini Nano reads hand sketches better (16 of 48 fully right on new test sketches, against 5 before), and beams fixed at one end and pinned at the other.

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

All 110 benchmarks pass. Most compare with closed-form solutions, the others with published values or OpenSees; each shows its source, error and tolerance in the app and in the [verification report](docs/verification-report.md). A second solver checks the main one on random frames and trusses in every test run. Rigid floors, response spectrum, direct analysis, moving loads, solids and the nonlinear analyses were also compared with OpenSees, and so were 2,500 random models and 1,000 second-order, buckling, spectrum and time history analyses: none differ. The theory and code of every new package of version 0.16 were reviewed by separate AI agents, not by the ones that wrote it. The nonlinear analyses are for research and teaching and were not compared with laboratory tests. Errors found in released versions are listed in [known issues](docs/known-issues.md). None of this replaces the judgment of a licensed engineer.

## Limits

- **Not a complete design program.** The checks cover members, not connections, detailing or seismic provisions. Lateral-torsional buckling is found by the member checks only, not by the analyses.
- **Nonlinear analysis is limited.** Frames follow large displacements with small strains; shells and solids stay linear. Pushover and nonlinear time history are not an ASCE 41 evaluation.
- **Not a CAD kernel.** No trimmed surfaces, STEP or IGES.
- **Size.** About 50,000 degrees of freedom solve in 1 to 3 s. In Chrome the WebAssembly solver reaches about 800,000 degrees of freedom (4 GB memory limit); larger models use a slower fallback.

Details: [theory manual](docs/theory-manual.md#16-known-limitations).

## Privacy

Projects are saved as `.nodal` files and in your browser's storage. Visits are counted with [GoatCounter](https://www.goatcounter.com/help/privacy), with no cookies and no personal data; it records the page, browser, screen size, country and referring site; your models never leave your computer unless you use Claude.

- **Connect to Claude**: what Claude asks and what Nodal answers, the model and its results, pass through a relay at Cloudflare. It stores no models, calls or results, only which apps you allowed. Nothing is sent before you click Allow, and Disconnect ends it. Do not use it for confidential work.
- **Claude with an API key**: your messages, images and the current model go straight from your browser to Anthropic.
- **Gemini Nano**: everything stays on your computer.

Keys are never stored in projects, links or the autosave.

## Run it yourself

```bash
git clone https://github.com/hse95/nodal.git
cd nodal
npm install
npm run dev        # development server
npm test           # unit tests and all 110 benchmarks
npm run test:ui    # browser tests
```

## Documentation

[User guide](docs/user-guide.md) · [Theory manual](docs/theory-manual.md) · [Verification report](docs/verification-report.md) · [Known issues](docs/known-issues.md) · [Component reference](docs/component-reference.md) · [Guide for Grasshopper users](docs/grasshopper.md)

## Credits

Built by Dr. Sam Smith ([drsamsmith.com](https://drsamsmith.com))

Uses [Solid](https://www.solidjs.com/), [Three.js](https://threejs.org/), [Manifold](https://github.com/elalish/manifold) and [rhino3dm](https://github.com/mcneel/rhino3dm); see [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). [MIT license](LICENSE).
