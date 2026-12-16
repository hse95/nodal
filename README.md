# Nodal

**Parametric modeling and structural finite element analysis in your browser.** Place components on a canvas, connect them with wires, and watch the 3D model and its structural response update as you drag a slider. Free, open source, no install, no account, no server.

### [Open Nodal](https://hse95.github.io/nodal/)

> [!IMPORTANT]
> Nodal is provided as is, without warranty. It is a tool for exploration, teaching and early-stage design. **Check every result independently before using it for any real design.** The "utilization" it reports is a simplified stress ratio and is not a design-code check.

[![Nodal showing a parametric portal frame building with bending moment diagrams](docs/media/hero.png)](docs/media/hero.png)

## Why Nodal

Parametric structural design usually needs a CAD package, a visual programming add-on and a finite element plug-in, each with its own license. I wanted one link I could send to a student or a colleague that opens a working parametric model with a real solver behind it, and that shows how far its answers can be trusted.

- **Everything runs on your computer.** The app is a static page. Your models never leave your computer. Visits are counted with GoatCounter, with no cookies and no personal data; it records the page, browser, screen size, country and referring site.
- **The solver is checked in the open.** 42 benchmarks against closed-form solutions and published reference values run in the test suite and inside the app, with the computed value, the reference, the error and the tolerance shown for each check.
- **It says what it does not do.** The [theory manual](docs/theory-manual.md) lists every formulation, sign convention and known limitation.

## See it in action

### Start from a template

The Templates tab of the ribbon shows each template with a small picture. Click or drag one to drop a complete small model onto the canvas: a beam, a continuous beam, a truss, a portal frame, a column or a plate. Each one has sliders for its size and loads and is checked against a hand calculation.

[![Inserting a simply supported beam and a portal frame from the Templates tab and moving their sliders](docs/media/templates.gif)](docs/media/templates.gif)

### Results that read like a textbook figure

A plane model opens square-on. Members are drawn as solids with their real cross-sections, supports look like what they are (a fixed end is a block with hatching, a pin is a pyramid, a roller sits on rollers), the deflected shape is a dashed line, and diagrams are filled bands with values at the peaks.

[![A fixed-fixed beam with its bending moment diagram and a table comparing computed values with the closed-form formulas](docs/media/beam.png)](docs/media/beam.png)

### Describe it, and edit what you get (optional)

The optional assistant builds ordinary components from a description or a sketch. It uses your own Anthropic API key and is off until you enter one. Results always come from Nodal's solver.

[![The assistant builds a simply supported W12x26 beam from one sentence: sliders, points, an AISC shape, supports, a line load, the analysis, a moment diagram and an AISC 360 check appear on the canvas, and the 3D view shows the result](docs/media/assistant.gif)](docs/media/assistant.gif)

### See how a verification model is built

Each of the 42 benchmarks can be opened written out with ordinary components, with a check at the end that compares the result with the reference values. Change a number and the check responds.

[![The portal frame benchmark opened as ordinary components: points, lines, sections, beams, supports, a load, the analysis and a table of computed and reference values](docs/media/components.png)](docs/media/components.png)

### Geometry, structure and results on one canvas

Sliders drive points, points drive lines, lines become truss bars, and the bar forces update while the slider moves. The panel shows the hand-calculated values for this truss: −7.07 kN in the rafters and +5.00 kN in the tie.

[![Dragging the height slider of a three-bar truss changes the bar forces live](docs/media/truss.gif)](docs/media/truss.gif)

### Parametric structures

A truss bridge whose span, depth and number of panels are sliders. The weight and the midspan deflection are read back into the graph, so they can drive anything else.

[![Changing the number of panels and the depth of a truss bridge](docs/media/bridge.gif)](docs/media/bridge.gif)

### Shells with stress contours

A hyperbolic paraboloid (hypar) concrete roof from four corner points, meshed with quadrilateral shell elements. Raising the corners changes the stress pattern as the shell moves from bending toward membrane action.

[![von Mises stress contours on a hypar shell roof while the corner rise changes](docs/media/shell.gif)](docs/media/shell.gif)

### Form-finding, then analysis

A flat grid of slightly slack lines is loaded upward and relaxed by dynamic relaxation, which gives a hanging-chain shape turned upside down. The found shape is then analyzed as a gridshell of steel tubes.

[![A gridshell rising as the slack factor of the form-finding grid increases](docs/media/gridshell.gif)](docs/media/gridshell.gif)

### Mode shapes and buckling shapes

Modal analysis of a tapered frame tower. Mode shapes and buckling shapes can be animated, with the frequency or load factor shown.

[![Animated first and third mode shapes of a tower](docs/media/modes.gif)](docs/media/modes.gif)

### Pushover with plastic hinges

A two-storey steel frame with plastic hinges carries its gravity loads, then is pushed sideways with a triangular pattern and P-Δ. The step slider shows the hinges forming in order (numbered in the 3D view), and the Capacity Curve component draws base shear against roof displacement. The collapse loads of simple plastic theory are checked to round-off by benchmarks B34–B38.

[![Stepping through a pushover: plastic hinges appear one by one on a two-storey frame while the capacity curve is drawn on the canvas](docs/media/pushover.gif)](docs/media/pushover.gif)

### Response spectrum and time history

A three-storey frame with floor masses: the response spectrum table lists each mode's period and mass share, and the time history under a ground acceleration record is plotted on the canvas and played back in the 3D view.

[![Playing back a time history: the frame sways while the roof displacement is plotted against time](docs/media/seismic.gif)](docs/media/seismic.gif)

### Optimization that drives the sliders

The evolutionary optimizer changes the width and depth of a beam to minimize its weight under a deflection limit, with a live convergence plot. It lands on the optimum that a hand calculation gives (100 mm wide, about 495 mm deep, about 990 kg).

[![The evolutionary optimizer reducing the weight of a beam while the convergence plot updates](docs/media/optimize.gif)](docs/media/optimize.gif)

## What is inside

**Parametric canvas**

- **290+ components** in 15 categories: parameters, math, lists, data trees, vectors and planes, curves, surfaces and solids, meshes, transforms, display, structure, form-finding, optimization and scripting.
- **Data trees** with longest-list, shortest-list and cross-reference matching, plus graft, flatten, simplify, reverse, path mapping and branch extraction.
- **Canvas tools**: fuzzy search on double-click, command palette (Ctrl/Cmd+K), wires colored by type, groups, notes, reusable clusters, undo/redo, copy and paste between projects, minimap, snapping, and help for every component.
- **AI assistant (optional)**: describe a structure, or paste a sketch, and Claude builds it from ordinary components. It uses your own Anthropic API key, is off until you enter one, and never produces results: those come from the solver.
- **For Grasshopper users**: the same habits (double-click search, typing shortcuts, Ctrl+G, data trees), a search that knows Grasshopper's names, and a [guide](docs/grasshopper.md).
- **Design aids**: AISC shapes, ASCE 7 load combinations, and member checks to AISC 360-16 and ACI 318-19, with benchmarks.
- **Realistic view and rendering**: studio lighting, material surfaces, optional shadows and contact shading, a path-traced Render button, and glTF export for Blender or Unreal Engine.
- **Teaching**: the stiffness method written out step by step for small models.
- **Sharing**: a link that carries the model, an embed mode for course pages, and offline use as an installed app.
- **Verification report**: a PDF of every benchmark, its reference, tolerance and outcome, for the version you are running.
- **Ribbon**: every component has its own icon, grouped in tabs by family, with search and a hover description. Click or drag to add. The ribbon can be hidden.
- **Templates**: ten ready-made groups of components (seven complete models and three building blocks) that drop into the open project, each with a thumbnail.
- **Verification models as components**: any of the 42 benchmarks can be opened written out with ordinary components, so you can see how it is built and change it.
- **Easy wiring**: drop a wire on a component or on empty canvas and Nodal offers what fits; right-click a wire to delete it.
- **Readable**: adjustable text size, labels that stay legible when zoomed out, and typeset formulas (KaTeX) in expressions, notes and tables.
- **Geometry**: lines, polylines, arcs, NURBS curves and surfaces, lofts, sweeps, revolves, meshes, Delaunay triangulation and solid booleans.
- **Script component**: your own JavaScript in a sandboxed worker.

**Structural solver**

| | |
|---|---|
| Elements | 3D frame (Euler–Bernoulli or Timoshenko, St. Venant torsion), truss, tension-only, compression-only, cable, two-node springs, spring supports, point masses, quadrilateral and triangular shells |
| Modeling | end releases, rigid offsets, section orientation, rotated supports, prescribed displacements, materials, parametric sections and CSV section tables |
| Loads | point, line (uniform or linear; global, local, projected), self-weight, temperature, area pressure, mesh loads, load cases and combinations |
| Analyses | linear static, second-order (P-Δ and P-δ), linear buckling, modal, response spectrum (ASCE 7-16 two-period spectrum or a table; CQC or SRSS; participation table), linear time history (Newmark, Rayleigh damping, ground acceleration or load records), geometrically nonlinear for cables, trusses and frames (co-rotational frames: large rotations, small strains; Newton–Raphson and arc-length, with the load–displacement path at a chosen node), pushover with plastic hinges (event-to-event; elastic–perfectly plastic or hardening hinges, optional axial force interaction and P-Δ; capacity curve, hinge order, step slider) |
| Results | deformed shape with animation, member diagrams, shell contours, reactions, utilization colors, click-to-inspect, sortable result tables with CSV export, an equilibrium check with every analysis |
| Also | section sizing, dynamic relaxation and force density form-finding, evolutionary optimization |

The solver runs in a Web Worker, so the interface stays responsive and a running analysis can be cancelled.

## Verification

[![The in-app verification panel listing benchmarks with computed and reference values](docs/media/verification.png)](docs/media/verification.png)

All 42 benchmarks pass, in CI and in the in-app Verification panel. A summary (the full table and the convergence plots are in the [verification report](docs/verification-report.md)):

| Group | Benchmarks | Result |
|---|---|---|
| Frames and trusses (17) | beam and frame closed forms, trusses, thermal load, hinges, offsets, two-node springs, a 3D frame against an independent solver | exact to round-off where the theory is exact; within 0.02 % elsewhere |
| Stability and dynamics (6) | Euler buckling, natural frequencies (also with point masses), P-Δ amplification, cable catenary | within 0.004 % for buckling and frequencies, 0.3 % for the cable |
| Dynamics (4) | response spectrum of an oscillator and of a two-storey shear building (SRSS and CQC), harmonic load and damped free vibration in time | spectrum results exact to round-off; time histories within 0.1 % of the closed forms |
| Large displacements (3) | cantilever rolled into a circle by an end moment, Lee's frame (NAFEMS NL7), Williams toggle | full circle exact to round-off; limit loads within 0.17 % and 0.21 % |
| Plastic hinges and pushover (5) | fixed–fixed beam and propped cantilever collapse, portal frame mechanisms, two-storey frame, hardening and axial force interaction | collapse loads of simple plastic theory to round-off; two-storey capacity curve within 0.2 % of OpenSeesPy |
| Shells (7) | Scordelis–Lo roof, pinched cylinder, pinched hemisphere, plates, patch tests | 0.2 %, 1.1 % and 0.07 % on the three classic shell problems; patch tests exact |

A second, deliberately simple solver (dense matrices, a different derivation, no shared code) cross-checks the main solver on 55 randomly generated frames and trusses in every test run.

## Examples included

Open **Examples** in the top bar. Each example states the key results you should see, and the test suite checks those numbers.

A quick-start truss, a parametric truss bridge, a portal frame building with load combinations, a pushover of a two-storey steel frame, the seismic response of a three-storey frame (response spectrum and time history), a space truss roof generated by a script, a gridshell found by dynamic relaxation, a cable net by the force density method, a hypar shell roof, a tower with modal analysis, section sizing of a truss, an evolutionary beam optimization, and all 42 verification benchmarks as one-click models.

[![Nodal in the dark theme showing a cable net](docs/media/dark.png)](docs/media/dark.png)

## What Nodal is not

- **Not a design program.** The code-check components (AISC 360 for W shapes, ACI 318 for rectangular concrete beams, ASCE 7 load combinations) report strengths and demand-over-capacity ratios for single members; they do not design members, connections or a whole structure, and they do not replace an engineer's check. The utilization shown on the model is `(|N|/A + |My|/Wy + |Mz|/Wz) / strength` and nothing more.
- **Not a CAD kernel.** Surfaces are untrimmed NURBS patches and solids are meshes. STEP and IGES are not supported in this version.
- **Not a general nonlinear solver.** Large displacements are followed for cables, trusses and frames (frames with small strains). Shells and springs are geometrically linear in the nonlinear analysis. Material nonlinearity is limited to concentrated plastic hinges in the pushover analysis, which is nonlinear static analysis for teaching and early design, not an ASCE 41 evaluation.
- **Not unlimited in size.** On GitHub's standard Linux runner, models of about 50,000 degrees of freedom solve in about 1 to 3 seconds (plane frame 0.8 s, shell plate 1.8 s, 3D building frame 2.6 s), single-threaded. The WebAssembly kernel can use at most 4 GB: in Chrome on a 15 GB machine it solved a 3D building frame of 811,200 degrees of freedom (426.7 million non-zeros in the factor, 3.9 GB) in 68 seconds. Larger models fall back to the TypeScript kernel, which is limited only by the computer's memory but much slower (1.2 million degrees of freedom took 14 minutes). Other browsers may allow less memory. Measurements are in [PROGRESS.md](PROGRESS.md).

The full list is in the [theory manual](docs/theory-manual.md#13-known-limitations).

## Your data

Projects are saved as `.nodal` files (plain JSON) with **File → Save**. The project you are working on, and the assistant's conversation about it, are also kept in your browser's storage so they are there when you come back. Your models never leave your computer. The optional assistant is the one exception you control: when you use it, your messages and the current model go to Anthropic with your own key.

**Visit counter.** Visits are counted with [GoatCounter](https://www.goatcounter.com), with no cookies and no personal data. It records the page, browser, screen size, country and referring site; your models never leave your computer. Only page views are counted, once per page load, with a fixed page name (`/` for the app, `/embed` for an embedded model): never the address after `?` or `#`, where share links carry the model, and nothing from inside the app. Browsers that send Do Not Track or Global Privacy Control are not counted. Ad blockers stop some visits from being counted, so the numbers are a lower bound. GoatCounter's [privacy policy](https://www.goatcounter.com/help/privacy) describes what it keeps.

Import: STL, OBJ, DXF, 3DM, CSV. Export: STL, OBJ, glTF, 3DM, DXF, CSV, and PNG or SVG images of the 3D view and of the canvas.

## Run it offline or host it yourself

Nodal is a static site. Build it once and open `dist/index.html` from any static file server, or copy `dist` to your own host.

```bash
git clone https://github.com/hse95/nodal.git
cd nodal
npm install
npm run dev        # development server
npm run build      # static build in dist/
npm run preview    # serve the build locally
```

## Build and test

```bash
npm test           # unit tests, component tests, examples, and all 42 benchmarks
npm run test:ui    # browser tests against the build (uses the installed Chrome)
npm run docs       # regenerate the verification report and the component reference
npm run bench      # solver timings on models of about 50,000 degrees of freedom
```

| Folder | Contents |
|---|---|
| `src/core` | data trees, expression parser, graph engine, optimizer |
| `src/geom` | curves, NURBS, surfaces, meshes, form-finding |
| `src/fe` | elements, sparse solver, analyses, results |
| `src/ref` | the independent reference solver used for cross-checks |
| `src/verify` | benchmark definitions (JSON), builders and runner |
| `src/components` | the component library |
| `src/ui` | canvas, 3D view, inspector, dialogs |
| `src/examples` | the example gallery |
| `docs` | [user guide](docs/user-guide.md), [theory manual](docs/theory-manual.md), [verification report](docs/verification-report.md), [component reference](docs/component-reference.md) |

Every push to `main` runs the tests and deploys the app to GitHub Pages.

## Credits and feedback

Built by Sam Smith at K-State (email me for feedback: samsmith@ksu.edu)

Nodal uses [Solid](https://www.solidjs.com/), [Three.js](https://threejs.org/), [Manifold](https://github.com/elalish/manifold) and [rhino3dm](https://github.com/mcneel/rhino3dm). See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

## License

[MIT](LICENSE)
