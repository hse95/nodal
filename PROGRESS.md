# Progress

Last updated 2026-12-29 (version 0.18.0). Written so that a new session can pick up from here.

## Versions 0.17 and 0.18

Connect to Claude: the relay (`relay/`, deployed at Cloudflare from `main`), the tab's side (`src/ai/connect.ts`, `relay.ts`, `connect-tools.ts`), the Allow page (`connect.html`, `src/connect-page.ts`), the panel (`src/ui/ConnectPanel.tsx`) and a tour that sets it up (`src/ui/Tour.tsx`). After a change to the tools run `npm run connect:tools`. Gemini Nano was removed in 0.18.0 (decision 191), so the notes on it below are history; `src/ai/basic/` is now used by the free reader on phones.

## Version 0.16.0

Five packages, corrections to earlier results, a new ribbon and tour (decisions 156–187). The theory is in the theory manual; the limits by topic in its Section 16; errors of released versions in `docs/known-issues.md`.

| Package | Code | Benchmarks, tests |
|---|---|---|
| Buildings | `src/fe/constraints.ts` (exact constraints), `mass.ts`, `story.ts`, `lateral.ts`, `addloads.ts`, `src/design/asce7.ts`, `asce7-calc.ts`, `src/components/seismic.ts` | B47–B56; `story`, `seismic`, `seismic-review`, `asce7`, `constraints` |
| Nonlinear analysis | `src/fe/uniaxial.ts`, `fiber.ts`, `links.ts`, `nonlinear.ts`, `src/components/nonlinear.ts` | B57–B72; `nonlinear-*` |
| Member design | `src/design/shapes.ts`, `aisc360.ts`, `physical.ts`, `steel-frame.ts`, `direct.ts`, `column.ts`, `concrete-frame.ts`, `calc-members.ts`, `src/data/aisc-more.ts`, `src/components/members.ts` | B73–B86; `members-*` |
| Moving loads, tendons | `src/fe/moving.ts`, `tendon.ts`, `src/components/bridge.ts` | B87–B96; `bridge*` |
| Solids, stages, creep | `src/fe/solid.ts`, `staged.ts`, `creep.ts`, `src/components/solids.ts` | B97–B110; `solids`, `solids-view`, `staged` |

The packages are tested together in `tests/merge-solids-story.test.ts`. Slack one-way members in second-order analysis: `solveSecondOrder`, `tests/second-order-braces.test.ts`. Ribbon: `open`, `over` and `settle` in `src/ui/Ribbon.tsx`, tabs in `STRUCTURE_TABS`. Tour: `src/ui/Tour.tsx` with `src/ui/assistantMode.ts`, `e2e/tour.spec.ts`. The OpenSees comparisons are run by hand from `scripts/crosscheck`; the stored numbers are in `tests/fixtures` and in the benchmarks B56 and B86.

State of 0.16.0: 1,520 unit tests; 110 of 110 benchmarks (624 checks); 350 components; multi-core solving (`src/fe/parallel.ts`, `parallel-factor.ts`, `team.ts`, `fronts.ts`) and the OpenSees export (`src/io/opensees.ts`, `scripts/crosscheck`).

Open: a message of Story Results still says that solids are not counted in story shears, but they are (`storyResults` in `src/fe/story.ts`). No comparison of the nonlinear analyses with laboratory tests. The texts of ASCE 7, AASHTO LRFD and EN 1992-1-1 could not be opened. A solver change that corrects a published result needs a row in `docs/known-issues.md`.

Speed: solids, 10,240 hexahedra (34,680 equations) in 5.6 s with 344 MB of WebAssembly memory; a cube of 22 × 22 × 21 in 5.2 s, 392 MB; a bar of 100 × 10 × 10 in 4.6 s (Node, one of two shared cores). Nonlinear time history of a 5-story space frame with 54 nodes, 105 fiber elements, 50,400 fibers, 5 rigid floors, two ground motions and 2,000 steps: 8 s with the bilinear law, 43 s with the curved law. Moving loads: about 2 s for 180 path elements with 361 stations.

## Version 0.15.0

Calculation report, influence lines, a solver fix (decisions 150–155). `src/io/report.ts` (`calculationReport`, `reportItems`; pure, works from engine outputs), `src/io/pdf.ts` (runs of Helvetica and Symbol, `texLine` for one-line formulas, `path`), `src/design/calc.ts` (written-out checks), `src/fe/influence.ts` (job type `influence`), `src/verify/builders-influence.ts` (B43–B45), `inclinedRoller` in `builders-06.ts` (B46). `ReportDialog` is in `src/ui/Dialogs.tsx`. Tests: `tests/influence.test.ts`, `tests/report.test.ts`, `e2e/report.spec.ts`.

## Version 0.14.0

Phone interface and Claude 5.6 (decisions 144–149). `src/ui/phoneMode.ts` decides (`phone()`: touch and small; `?phone=1` or `?phone=0` by hand) and holds the shared signals. `src/ui/phone/`: `PhoneApp.tsx` (shell, tabs, keyboard), `ModelTab`, `GraphTab` (add and connect lists), `NewTab`, `MoreTab`, `Sheet.tsx` (panel and popups), `values.tsx` (input rows, result tables), `quick.ts` (forms), `install.tsx` and `steps.ts` (Home Screen), `phone.css`. Shared code asks `phone()` where it differs: `Canvas.tsx` (`onFinger`), `Viewport.tsx` (`viewPad`, touch), `Inspector.tsx` (`PortWires`), `store.ts` (share sheet for files), `session.ts` (replaces the model). The free reader is `src/ai/basic/reader.ts`; its test sentences in `tests/reader-cases.ts` were written before it (first scores: 36 of 36 and 22 of 30 new sentences, 47 of 48 changes; all pass now, so they no longer measure it). iPhone check: Actions → *iPhone check (manual)*; pictures land on the branch `iphone-shots`.

## Version 0.13.0

Interface sweep; no solver change (decisions 139–143). New files: `src/ui/UiIcon.tsx` (interface icons), `src/ui/Tip.tsx` (one tooltip layer for `data-tip="Name|text"`), `src/ui/glb.ts` (glTF export, moved out of the removed `render.ts`). `src/ui/Ribbon.tsx` `settle()` picks how many names fit. `src/ui/untangle.ts` `tidy()` also separates groups. `src/ui/scene.ts` `loads()` moves arrows that would lie inside a member. The 3D bars use CSS container queries on `.v-bars`. Tests: `e2e/interface.spec.ts`. `scripts/record-ai-media.mjs` records both README assistant animations from saved answers.

## Version 0.12.0

Gemini Nano reads a sketch with two questions (`src/ai/basic/sketch.ts`: `LOOK_PROMPT`, the number questions per kind, `sketchToForm`; decisions 135–137). `src/ai/nano.ts` uses it whenever an image is attached, and falls back to the whole form if an answer is not JSON. Measuring: `tools/sketches/random-sketches.mjs` draws sketches with known answers; the eval bundle's `__sketchStart({ base, reps, read: true })` runs them in Chrome; `tools/on-device-eval/rescore.ts` scores saved answers again with the current code, without the model. Answers vary between sessions (Chrome ignores topK on the web), so compare several runs. Known weak: truss panels, frame bays and stories, walls read as pins, two pins read as pin and roller.

## Version 0.11.0

Gemini Nano mode builds at once and shows a table (`src/ai/basic/describe.ts`); follow-ups change the latest model (`src/ai/basic/correct.ts`: prompt, field guards, phrases, load carry-over; `src/ai/session.ts`: `sendBasic`, `buildInto`, `currentBasic`, `rebuildWith`; `src/ui/store.ts`: `removeNodes`). Chat replies render tables and math (`src/ai/markdown.ts`, `src/ui/Markdown.tsx`, `src/ui/markdown.css`). Decisions 130–134. Tests: `tests/basic-correct.test.ts`, `tests/markdown.test.ts`, `e2e/nano.spec.ts`, `e2e/chat-format.spec.ts`. Measuring follow-ups on a real computer: `window.__corrStart({ reps: 3 })` from the eval bundle; results in `tools/on-device-eval/RESULTS.md`.

## Version 0.10.0

Gemini Nano as a second AI model in a basic mode (decisions 126–129): `src/ai/nano.ts` (availability, download from a click, `readForm`), `src/ai/basic/` (form and instructions, `refine.ts` for units and phrases, `build.ts` for the builders, `cases.ts` for the test cases), `src/ai/session.ts` (`sendBasic`, `editForm`, `buildBasic`), `src/ui/Assistant.tsx` (`NanoCard`, `FormCard`, the *AI model* choice in `localStorage` key `nodal.ai.engine`). The Claude system prompt (`src/ai/system-prompt.md`, `src/ai/catalogue.ts`) is rewritten. Tests: `tests/basic-form.test.ts`, `tests/basic-refine.test.ts`, `e2e/nano.spec.ts` (a stand-in for Chrome's `LanguageModel`). Measuring Nano on a real computer: `npm run eval:bundle`, then load `tools/on-device-eval/eval.bundle.js` in a Chrome tab on the site and call `__evalStart({ reps: 3, models: ['nano'] })`; results in `tools/on-device-eval/RESULTS.md`.

## Version 0.9.0

Components on the canvas: icon in the middle and full port names by default, four settings under View; generated layouts spread out so nothing overlaps (decisions 123–125); minimap drag fixed; demo recorder removed. Tests: `tests/canvas-layout.test.ts` (every example, template and benchmark in all four settings) and `e2e/canvas-display.spec.ts` (the same measured in a browser, the minimap, the spreading command).

## Version 0.8.0

OpenRouter removed (decision 122): the AI Assistant uses only the user's Anthropic key again. On 2026-12-20 every free OpenRouter model failed in the same hour for provider-side reasons, tested from Sam's browser on the live site. Kept from 0.7: autosave, the AI Assistant label and icon, the privacy note, the demo sketches and the recorder. Removed: `src/ai/orauth.ts`, `openrouter.ts`, `provider.ts`, `src/ui/DevBench.tsx` and their tests. Old OpenRouter data in a browser is deleted at start-up (`forgetOpenRouter` in `src/ai/key.ts`).

The demo recorder (`tools/record-demo`) was removed at Sam's request; the README has no AI Assistant GIFs.

## Version 0.7.0 (OpenRouter parts removed in 0.8.0)

Request: OpenRouter sign-in for the AI Assistant, American image-reading models only, autosave, a clear "AI Assistant" label, a model test bench, README demo animations from real model output. Solver, components and benchmarks unchanged. Decisions 111–119.

Baseline (2026-12-20): type check clean; 600 unit tests; 40 browser tests; 42 of 42 benchmarks.

| Part | State |
|---|---|
| Autosave | Done: `src/ui/store.ts` (1 s debounce, page-hide save with a localStorage rescue copy, layout record, Clear autosave, Saving/Saved), restore toast with Undo in `App.tsx`; `e2e/autosave.spec.ts` |
| OpenRouter sign-in | Done: `src/ai/orauth.ts` (PKCE, state check, exchange, memory key, Stay signed in), return handled at start-up in `App.tsx`; tested with OpenRouter fully mocked (`e2e/openrouter.spec.ts`, `tests/openrouter.test.ts`). Not tested against the real OpenRouter from here (the build machine cannot reach it, and signing in needs Sam's account): see "To test by hand" |
| Models and requests | Done: `src/ai/openrouter.ts` (allowlist, live list, prices, tool calls or JSON mode, error texts), `src/ai/provider.ts`; Anthropic path unchanged (`e2e/assistant.spec.ts` now picks it explicitly) |
| AI Assistant label | Done: `src/ui/AiIcon.tsx`, panel header line, badge, tooltip, footer line, privacy note |
| Test bench | Removed in 0.8.0 with OpenRouter |
| Sketches | Done: `tools/sketches/make-sketches.mjs` → `docs/demo/sketch-beam.*`, `sketch-frame.*` (Caveat, OFL) |
| Demo animations | Dropped: the recorder was removed in 0.8.1 at Sam's request |
| Docs | README (AI Assistant section, privacy), user guide (AI Assistant, autosave), About dialog, CHANGELOG, THIRD_PARTY_LICENSES, version 0.7.0 |

End state: type check clean; 615 unit tests; 51 browser tests; 42 of 42 benchmarks.

## Version 0.6.0

Work follows the seven phases in PLAN.md section 15; each phase is pushed to `main` only when the type check, all unit tests, all browser tests and all benchmarks pass (28 at the start of the round, 33 after phase 4).

Baseline before 0.6.0 (2026-12-16, this build machine, 2 cores): type check clean; 324 unit tests; 32 browser tests; 28 of 28 benchmarks; `npm run bench`: shell plate 7.0 s (factor 4.8 s), plane frame 2.2 s (factor 1.3 s), 3D building frame 33.9 s (factor 30.2 s). This machine is about 1.5 times slower than the figures recorded for 0.5.0 below.

| Phase | State |
|---|---|
| 1 Assistant conversation kept | Done: `src/ai/session.ts`, `src/ai/chat-cap.ts`; 3 unit tests, 2 browser tests |
| 2 Visit counter | Done: `src/ui/visits.ts`; 3 unit tests, 3 browser tests (the build served under the live address; GoatCounter answered locally). Live check (2026-12-16): the GoatCounter site `hse95-nodal` was created; a visit to the live site was counted (`/`, "Nodal"). Region and language collection are off, to match the privacy text |
| 3 Solver kernel | Done: `src/fe/supernodal.ts`, `src/fe/kernel/kernel.c` (+ `wasm.ts`), `src/fe/ordering.ts`, `src/fe/factor.ts`; Solver menu; 506 unit tests (benchmarks and cross-check on three kernels), browser test of the kernel choice. Memory limit: measured with `.github/workflows/memory.yml` (see below) |
| 4 Co-rotational frames, springs, masses | Done: `src/fe/corot.ts`, `solveNonlinear` rewritten for frames (`src/fe/analysis.ts`), springs and masses in `src/fe/model.ts` and `src/fe/system.ts`, components Spring and Point Mass, Monitor input on Nonlinear Analysis; benchmarks B29–B33 (`src/verify/builders-06.ts`); `tests/corot.test.ts` (8 tests); 539 unit tests and 38 browser tests pass |
| 5 Pushover | Done: `src/fe/pushover.ts`, components Plastic Hinges, Pushover Analysis, Capacity Curve (chart widget), hinges and step slider in the Result View, result tables; plastic moduli on sections; benchmarks B34–B38 (`src/verify/builders-pushover.ts`); `tests/pushover.test.ts` (8 tests, including the OpenSeesPy comparison); browser test `e2e/pushover.spec.ts`; example `pushover-frame` |
| 6 Response spectrum, time history | Done: `src/fe/dynamics.ts`, components Response Spectrum, Time History, Plot; envelope and frame handling in the view (frame slider, animation); result tables for modes and time history; benchmarks B39–B42 (`src/verify/builders-dynamics.ts`); `tests/dynamics.test.ts` (5 tests); browser test `e2e/dynamics.spec.ts`; example `seismic-frame` |
| 7 Docs and release | Done: README (features, verification groups, speed and memory limit, "What Nodal is not", new animations `pushover.gif` and `seismic.gif` recorded by `scripts/record-media.mjs`), user guide, theory manual (2.4, 2.6, 7, 8), generated verification report (42 of 42, 144 checks) and component reference (299), CHANGELOG, PLAN, DECISIONS 87–110, version 0.6.0. End state: 600 unit tests, 40 browser tests, 42 benchmarks on three kernels |

### Solver speed, before and after (phase 3)

`npm run bench -- --all` on the build machine (2 cores; Node 22). "Before" is the configuration of 0.5.x (reference kernel, minimum-degree ordering), "after" the default of 0.6.0 (WebAssembly kernel, ordering by predicted work). Times are for the whole analysis unless marked.

| Model | Free DOF | Before: ordering, nnz(L), factor, total | After: ordering, nnz(L), factor, total | Speed-up (total) |
|---|---|---|---|---|
| Shell plate 91 × 91 | 48,606 | minimum degree, 11.0 M, 7.6 s, 9.4 s | nested dissection, 9.3 M, 0.48 s, 2.0 s | 4.7 × |
| Plane frame 60 bays × 140 stories | 51,240 | minimum degree, 5.3 M, 1.6 s, 2.2 s | nested dissection, 5.5 M, 0.24 s, 0.97 s | 2.3 × |
| 3D building frame 12 × 12 × 50 | 50,700 | minimum degree, 22.5 M, 42.8 s, 46.1 s | nested dissection, 20.1 M, 2.8 s, 3.9 s | 12 × |

The TypeScript supernodal kernel (the fallback) with the new ordering: plate 5.2 s, plane frame 2.6 s, 3D frame 29.1 s. The reference times vary by ±25 % between runs on this machine (33.9 s at the baseline, 46.1 s here). The CI runner's figures are printed by the "Solver speed" step of every CI run. First CI run with the new kernel (commit 99963b3, GitHub ubuntu-latest): plate 1.82 s (factor 0.44 s), plane frame 0.84 s (factor 0.22 s), 3D building frame 2.63 s (factor 1.79 s); the target of 5 s for the 3D frame on the CI machine is met.

### New benchmarks (phase 4)

| Benchmark | Check | Reference | Computed | Error | Tolerance |
|---|---|---|---|---|---|
| B29 rolled cantilever, 20 elements | full turn: tip back at the support, rotation 2π | 0, 0, 6.283185 | 6e-14 m, 3e-14 m, 6.283185 | 6e-14 m, 3e-14 m, 6e-12 % | 1e-6 m, 1e-6 m, 1e-4 % |
| | half turn: tip rise 2EI/M | 0.636620 m | 0.637275 m | 0.10 % | 0.2 % (chord error θ²/24 of straight elements) |
| | quarter turn: tip x, z | −0.363380, 0.636620 m | −0.363217, 0.636783 m | 0.045 %, 0.026 % | 0.1 % |
| B30 Lee's frame, 20 + 20 elements, 60 arc-length steps | limit load PL²/EI | 18.552 (NAFEMS NL7) | 18.582 | 0.16 % | 0.5 % |
| | deflection at the limit, uy/L | 0.407 | 0.4072 | 0.05 % | 1 % |
| B31 Williams toggle, 20 + 20 elements, 120 arc-length steps | limit load | 150.622 N (exact elastica) | 150.932 N | 0.21 % | 0.5 % |
| | crown deflection at the limit | 5.894 mm | 5.929 mm | 0.59 % | 1.5 % |
| B32 springs | cantilever tied by a spring: tip deflection, spring force | P/(k+3EI/L³), kδ | same | 2e-13 % | 1e-7 % |
| | column on a rotational spring: top sway | HL³/3EI + HL²/kr | same | 2e-8 % | 1e-4 % |
| B33 point masses | tip mass on a massless cantilever: f | √(3EI/mL³)/2π = 3.0752 Hz | 3.0752 Hz | 3e-13 % | 1e-7 % |
| | disc on a shaft: f | √(GJ/(L·Jm))/2π = 19.0714 Hz | 19.0714 Hz | 0 | 1e-7 % |

### Largest model in a browser (phase 3)

`.github/workflows/memory.yml` (run by hand on GitHub's ubuntu-latest, 15 GB, Chrome 158), 3D building frames of 12 × 12 bays:

| Stories | Free DOF | nnz(L) | WebAssembly memory | Factor | Total | Kernel |
|---|---|---|---|---|---|---|
| 400 | 405,600 | 204.9 M | 1.94 GB | 15.2 s | 22.3 s | WebAssembly |
| 500 | 507,000 | 262.3 M | 2.45 GB | 28.9 s | 40.6 s | WebAssembly |
| 600 | 608,400 | 315.8 M | 2.94 GB | 34.7 s | 49.4 s | WebAssembly |
| 700 | 709,800 | 371.9 M | 3.44 GB | 41.4 s | 58.3 s | WebAssembly |
| 800 | 811,200 | 426.7 M | 3.93 GB | 46.9 s | 68.1 s | WebAssembly |
| 900 | 912,600 | 483.8 M | over 4 GB | 599 s | 624 s | TypeScript (automatic fallback) |
| 1200 | 1,216,800 | 650.1 M | over 4 GB | 813 s | 862 s | TypeScript (automatic fallback) |

The WebAssembly kernel's limit is its 4 GB address space (wasm32); beyond it the TypeScript kernel takes over automatically, limited by the browser's memory for ordinary arrays (1.2 million DOF still solved; the run stopped at its last size, not at a failure). Other browsers may allow less.

### New benchmarks (phase 6)

| Benchmark | Check | Reference | Error | Tolerance |
|---|---|---|---|---|
| B39 oscillator, response spectrum | period; mass share; base shear and displacement (descending branch); base shear (plateau); base shear (table) | closed forms with ASCE 7-16 Sa | ≤ 2e-13 | 1e-9 |
| B40 two-storey shear building | T1, T2, mass share; base shear and roof displacement by SRSS and by CQC | hand calculation (closed-form modes) | ≤ 3e-14 | 1e-9 |
| B41 harmonic load, 5 % damping | largest displacement; at 3T; at 6T | closed form (Chopra 2017, 3.2) | 0.015 %; 0.08 %; 0.02 % | 0.2 %; 0.5 %; 0.5 % |
| B42 damped free vibration | start u0 = P/k; ratios after TD/2, TD, 5TD | closed form (logarithmic decrement) | 3e-14; 0.09 %; 0.085 %; 0.033 % | 1e-9; 0.3 % |

### New benchmarks (phase 5)

| Benchmark | Check | Reference | Computed | Error | Tolerance |
|---|---|---|---|---|---|
| B34 fixed–fixed beam, UDL | first hinges, collapse | 12Mp/L² = 118,333 N/m; 16Mp/L² = 157,778 N/m | same | 3e-13; 1e-13 (relative) | 1e-9 |
| B35 propped cantilever, UDL | first hinge; collapse (node at the hinge) | 8Mp/L² = 78,889 N/m; (6+4√2)Mp/L² = 114,950 N/m | same | 2e-12; 3e-12 | 1e-9 |
| | collapse, 20 equal elements | 114,950 N/m | 115,046 N/m | 0.084 % (upper bound) | 0.2 % |
| B36 portal frame | beam, sway, combined mechanisms | 8Mp/(VL) = 355; 4Mp/(Hh) = 355; 6Mp/(Hh+VL/2) = 266.25 | same | 1e-12 to 4e-12 | 1e-9 |
| B37 two-storey frame | collapse load factor | 7.395833 (kinematic theorem, exact) | 7.395833 | 2e-10 | 1e-9 |
| | whole capacity curve | OpenSeesPy 3.8 | at every hinge event | ≤ 0.04 % | 0.2 % (unit test) |
| B38 hinge laws | hardening: load at target | 129,603.17 N | 129,603.17 N | 1e-10 | 1e-6 |
| | interaction, P = 0.4 Py: wide flange, rectangle | 83,780 N; 99,400 N | same | 3e-14; 1e-14 | 1e-9 |

Bundle: the main chunk is 1,418 kB (445 kB gzipped) after phase 6, 1,386 kB (433 kB) after phase 5, 1,343 kB (420 kB) after phase 4, against 1,301 kB (404 kB) for 0.5.1; the kernel bytes (13 kB) load after the page. The solver is in the main chunk because the Verification panel and the benchmark components run it on the main thread; moving it behind a dynamic import is a possible later saving.

## State of 0.5.x

Version 0.5.0 is built, tested and deployed. Versions 0.2.0 to 0.5.0 change the display, the editor and the verification tools only (see CHANGELOG.md); the solver in `src/fe` is unchanged since 0.1.0. Live app: <https://hse95.github.io/nodal/> (deployed by `.github/workflows/ci.yml` on every push to `main`).

| Check | Result |
|---|---|
| `npm run typecheck` | clean (strict mode) |
| `npm test` | 321 tests pass: data trees and engine (51), benchmarks (28), benchmarks rebuilt from components (28), cross-check and sparse solver (59), components and geometry (12), examples (40), templates (11), editor helpers, formulas and icons (14), nonlinear (4), assistant (26), design benchmarks (23), new components (18), step-by-step method, PDF and aliases (7) |
| `npm run test:ui` | 31 browser tests pass in headless Chrome against the production build, each asserting an empty console |
| Verification | 28 of 28 benchmarks pass, 93 checks, in the tests and in the in-app panel |
| CI | type check, tests, build, browser tests and deploy all green on GitHub |

The live URL returns the app's HTML. The no-console-errors check was run on the identical production build locally and on the GitHub runner; the build environment could not open the live URL in a browser (outbound access to github.io is blocked there), so that last step should be confirmed once by opening the link.

## Measured performance

Solver, `npm run bench` (Node 22, 2-core cloud VM; a current laptop is usually faster):

| Model | Free DOF | Non-zeros in the factor | Factorization | Whole analysis |
|---|---|---|---|---|
| Plane frame, 60 bays × 140 stories | 51,240 | 5.3 M | 1.1 s | 1.7 s |
| Shell plate, 91 × 91 nodes | 48,606 | 11.0 M | 3.8 s | 5.3 s |
| 3D building frame, 12 × 12 bays × 50 stories | 50,700 | 22.5 M | 18.9 s | 21.1 s |

Target: about 50,000 DOF in a few seconds. **Met for plane frames, borderline for shells, not met for 3D frames.** The cause is the scalar up-looking factorization; a supernodal or multifrontal kernel with dense blocks (or a compiled WASM kernel) should give a factor of 3 to 5.

Interface:

| Target | Measured |
|---|---|
| Canvas about 60 fps with 500 components | 60 fps median while panning 500 components (headless Chrome, software rendering) |
| First load under about 3 MB | 1.04 MB (1,021 kB script, 303 kB gzipped; 22 kB CSS) |
| Heavy modules lazy | Manifold 0.59 MB, rhino3dm 2.75 MB and KaTeX 0.29 MB (plus its fonts) load on first use only |
| All 28 benchmarks in the browser | about 5 s |

## Not done, against the brief

1. **OpenCascade / B-rep kernel**: no trimmed surfaces, solid fillets or shelling; **no STEP or IGES import or export**. Solids are closed meshes.
2. **Rust/WASM solver kernel**: the WebAssembly kernel of 0.6.0 is C compiled by Clang, not Rust (the Rust wasm target could not be downloaded here; decision 81). It is benchmarked against the TypeScript kernels.
3. **WebGPU**: not used.
4. **Large-displacement shells**: frames, trusses and cables follow large displacements since 0.6.0; shells and springs stay linear in the nonlinear analysis (decision 89).
5. **Accessibility and tablet**: partial; see PLAN.md phase 10.

### Open items from version 0.6.0

- **First load**: the main chunk grew by 117 kB (41 kB gzipped) over 0.5.1, mostly the new solver code (supernodal factorization, co-rotational element, pushover, dynamics) and benchmark builders. The solver is in the main chunk because the Verification panel and the benchmark components run it on the main thread; loading it on demand would need those to become asynchronous. The kernel bytes (13 kB) already load after the page.
- **Co-rotational tangent**: symmetrized central differences of the exact forces (decision 88). An analytic consistent tangent would be faster per iteration.
- **Pushover**: concentrated hinges only; the axial force interaction is applied when a hinge forms and then kept (decision 96); biaxial bending hinges are uncoupled.
- **Dynamics** (linear analyses): one direction of ground motion at a time; Rayleigh damping only; base shear of a time history excludes damping forces (decision 110).
- **Live checks after deploy** (2026-12-16, Chrome): the live site loads with an empty console, the counter request goes out once per load with the fixed fields only, and the visit appears at https://hse95-nodal.goatcounter.com. GoatCounter collects referrer, browser, screen size, country and sessions; region, language and individual page views are off. The account email still needs to be confirmed from GoatCounter's message.

## Known limitations of what is there

The complete list is Section 16 of the theory manual.

- Triangular shells have a constant-strain membrane: use quadrilaterals where possible.
- Shell stresses are element-center values averaged at nodes; peaks at edges are underestimated on coarse meshes.
- Shell loads are lumped to nodes; no shell temperature load; no line loads on shell edges.
- No lateral–torsional buckling in the analyses (the member checks cover it), no warping torsion, no shear-center offset for channels, tees and angles.
- Buckling analysis treats tension-/compression-only members as ordinary bars.
- Curve offset does not trim self-intersections; fillet works on polylines; loft, sweep and surface offset are interpolated approximations.
- The utilization is a simplified stress ratio; the design components give code ratios.
- Rotated supports are treated as global-axis supports for cable members in the nonlinear analysis.
- The "duplicate elements" warning is the only guard against accidentally doubled geometry (it caught a doubled leg in the tower example during development).

## Added in 0.2.0, and what is still rough there

- `src/ui/preview.ts` decides which outputs are drawn (only the last stage of a structural chain). The rule works on what is wired, so two separate Result Views of the same model are both drawn on top of each other; switch one off.
- Force diagrams label member ends and peaks. A member split into elements is recognized by collinear elements meeting at an unsupported node with no third member; values at such nodes are written only at a local peak.
- Templates (`src/templates/index.ts`) are tested by `tests/templates.test.ts`. The three building blocks are not solved in the tests because they wait for wires.
- Text size scales canvas components through the zoom, so on the canvas it has the same effect as zooming in. Legible zoom enlarges titles and port names when zoomed out, up to what fits; below about 45 % zoom text is still too small to read.
- Typeset formulas need KaTeX to load once (about 0.3 MB); until then a plain-text form is shown.
- The side panels still take about 480 px, so on a screen narrower than about 1300 px the canvas and the 3D view are cramped. The layout buttons (canvas only, 3D only, stacked) are the remedy for now.
- The 3D view follows the model after a fit. This is not yet a setting.

## How to continue

- Solver speed: the supernodal WebAssembly kernel is in place (0.6.0). Next steps would be relaxed supernode amalgamation and threads (which need cross-origin isolation, not available on GitHub Pages); `scripts/perf.mts` measures it and every benchmark guards it.
- B-rep: add opencascade.js as a lazily loaded module behind `src/io/formats.ts` (STEP/IGES) and new surface components; keep it out of the first load.
- Shells in large displacement: a co-rotational shell frame in `solveNonlinear` (`src/fe/analysis.ts`), following `src/fe/corot.ts`; benchmark with the large-deflection pinched hemisphere.
- First load: move the solver behind a dynamic import (make `runBenchmark` and the benchmark components asynchronous).
- Pushover with hinges: interaction surface followed after a hinge forms (iterate each segment), rotation capacity. Spread of plasticity is in the nonlinear static analysis since 0.16.0.
- A better membrane triangle (for example an Allman-type or ANDES element) in `src/fe/shell.ts`; benchmark B22 has a triangle row to compare against.

## Rules for changes

- Run `npm test` after any change to `src/fe`, `src/geom` or `src/core`. No benchmark may regress.
- `npm run docs` regenerates the verification report and the component reference; commit the result.
- `node scripts/record-media.mjs` re-records the README images from the running build.
