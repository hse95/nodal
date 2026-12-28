# Plan

The ten phases of the build brief, with a checklist for each. `[x]` done and tested, `[~]` partly done (the gap is described), `[ ]` not done. PROGRESS.md has the details and the measurements; DECISIONS.md explains every departure from the brief.

The headless layers (engine, geometry, solver, benchmarks) were built and tested first, then the component library, then the interface, so the order of work differed from the numbering below (decision 28).

## 1 Foundation
- [x] Repository, TypeScript strict mode, Vite, ES modules
- [x] CI: type check, tests, build, browser tests, deploy to GitHub Pages on every push to main
- [x] App shell, light and dark themes, resizable / swappable / stackable layout
- [x] Versioned project file (`.nodal`, schema 1) with a migration hook
- [x] Autosave to IndexedDB

## 2 Canvas and data engine
- [x] Data trees, branch and item matching (longest, shortest, cross), tree operations; 51 unit tests
- [x] Incremental graph engine, type coercion, cycle detection, async components
- [x] Node editor: pan, zoom, minimap, snapping, search on double-click, component list, command palette
- [x] Wires colored by type; OK / warning / error / disabled states with messages
- [x] Sliders, toggles, value lists, panels, graph mapper, notes
- [x] Undo/redo, copy/paste across projects, multi-select, align, keyboard shortcuts
- [x] Groups and reusable clusters
- [x] Built-in help for every component

## 3 Core geometry
- [x] Points, vectors, planes, lines, polylines, transforms, lists, math
- [x] Three.js viewport: orbit, standard views, fit, display modes, section plane, labels, screenshots

## 4 Advanced geometry
- [x] NURBS curves and surfaces (native kernel), lofts, sweeps, revolves, offsets, intersections
- [x] Meshes, Delaunay, quad remesh (simple), Manifold booleans
- [x] Import: STL, OBJ, DXF, 3DM, CSV. Export: STL, OBJ, glTF, 3DM, DXF, CSV, PNG, SVG
- [ ] OpenCascade B-rep kernel: trimmed surfaces, solid fillets, **STEP and IGES** (decision 21)

## 5 Frame and truss FE
- [x] Truss, frame (Euler–Bernoulli / Timoshenko), releases, offsets, orientation, springs
- [x] Tension-only, compression-only and cable members
- [x] Materials, sections, CSV section tables, supports (rotated, prescribed), all listed loads, cases, combinations, envelopes
- [x] Sparse LDLᵀ solver in a worker; model checks; equilibrium check; statistics
- [x] Benchmarks 1–16; independent reference solver; randomized cross-check
- [x] Two-node spring element (version 0.6.0; nodal spring supports as before)

## 6 Stability, dynamics, nonlinear
- [x] Second-order analysis, linear buckling, modal analysis (lumped and consistent mass)
- [x] Newton–Raphson and arc-length for truss and cable members
- [x] Large displacements of frames: co-rotational formulation (version 0.6.0, decisions 87, 88); benchmarks 29–31
- [~] Large displacements of shells: not implemented; shells stay linear in the nonlinear analysis (decision 89)
- [x] Point masses in modal analysis (version 0.6.0, decision 91); benchmark 33
- [x] Benchmarks 17–21

## 7 Shells
- [x] MITC4 + QM6 quadrilateral, DKT + CST triangle, drilling stiffness, warp correction
- [x] Surface meshing by size, area loads, contours, principal directions
- [x] Benchmarks 22–28 with convergence studies

## 8 Form-finding and optimization
- [x] Dynamic relaxation, force density
- [x] Evolutionary optimizer with local search, live convergence plot, reinstating designs
- [x] Section sizing

## 9 Examples, verification panel, documentation
- [x] 10 examples plus all 28 benchmarks as one-click models, each with stated results that the tests check
- [x] In-app verification panel with pass/fail table and convergence plots
- [x] README, user guide, theory manual, generated verification report and component reference, licenses

## 10 Polish
- [x] Performance measured against the targets (PROGRESS.md)
- [x] 50,000-DOF target: met for all three model types from version 0.6.0 (supernodal factorization in WebAssembly)
- [x] First-run tour
- [~] Accessibility: labels, focus styles, keyboard menus and shortcuts; components on the canvas cannot yet be reached with Tab alone
- [~] Tablet: pointer events are used throughout, but it has not been tested on a tablet

## 11 Version 0.2.0: clearer results and easier editing (requested after the first release)
- [x] Clean result display: one stage of a structural chain drawn, front view for plane models, bold members, banded diagrams with values at peaks, truss forces by color, labels that do not overlap or leave the view
- [x] Typeset formulas (KaTeX): expressions, notes, benchmark comparison table, verification dialog and report
- [x] Adjustable text size, remembered; legible text when zoomed out
- [x] Right-click a wire to delete it
- [x] Templates: seven complete models and three building blocks, each complete model tested against a hand calculation
- [x] Easier editing: wire dropped on a component or on empty canvas, drag from the list, quick result controls in the 3D view, undo from anywhere, rename by double-click, readable zoom on open
- [~] Narrow screens: the side panels are slimmer below 1320 px, but there is no automatic collapse

## 12 Version 0.3.0: ribbon, icons and a realistic view (requested)
- [x] Ribbon with a tab per component family, plus Templates, Examples and Verification; search; hover help; can be hidden
- [x] An icon for every component and a thumbnail for every template, example and benchmark, all drawn for Nodal
- [x] Templates dragged from thumbnail cards
- [x] Realistic display: section solids, material colors, shadows; Lines display kept
- [x] Clear support symbols (fixed, pinned, roller, spring), better load and reaction arrows, moment arcs
- [x] Deflected shape as a dashed line
- [x] Fit all, Auto fit, F key; fit avoids the toolbar, notes and legend
- [x] Verification models opened as ordinary components, with a Verification Check component; all 28 tested
- [ ] Not done: icons have no text labels under them (hover shows the name); touch devices have no hover, so the search field is the fallback there

## 13 Version 0.4.0: optional AI assistant (requested)
- [x] Chat panel in the side panel, opened from the ribbon and the View menu; resizable, hideable
- [x] Bring-your-own Anthropic key, session-only by default; model choice; Forget key; privacy note
- [x] Streaming client with plain fetch; 401, 429/529 with retry, network failure, Stop
- [x] Tool layer on the editor's command layer with validation; one undo step per turn; action list; highlight
- [x] System prompt: hand-written rules plus a catalogue generated from the registry
- [x] Images by file, paste and drop, scaled down in the browser
- [x] Tests with a scripted API: unit and browser, hand-formula checks for beam, cantilever and portal frame
- [ ] Not verified: a live call to Anthropic (no key in the build environment)

## 14 Version 0.5.0: Grasshopper familiarity, design aids, realism, teaching, sharing (requested)
- [x] Search aliases for Grasshopper names, typing shortcuts, in-app guide and `docs/grasshopper.md`
- [x] 37 new components (lists, trees, tween, pipe, panels, diagrid, space truss, generators, subdivision, deformations, sun)
- [x] AISC shapes, ASCE 7 combinations, AISC 360 and ACI 318 checks with benchmarks
- [x] Image-based lighting, material surfaces, ambient occlusion, shadow switch, Options menu
- [x] Render (path tracing) and glTF export of the view
- [x] Verification report as PDF
- [x] Stiffness method step by step (removed in 0.15.0)
- [x] Share link, embed mode, offline use
- [x] Slider animation and video recording
- [x] Icon audit: every icon unique (tested), weak ones redrawn
- [x] Live call of the assistant to the Anthropic API verified
- [x] Solver in a worker (done in 0.1.0)
- [ ] WebAssembly sparse solver (decision 69)
- [ ] Modal and buckling were already there; code checks beyond W shapes and rectangular beams are not
- [ ] Templates that use the new generators and panels

## 15 Version 0.6.0: faster solver, nonlinear frames, pushover, dynamics (requested)
- [x] Phase 1: the assistant's conversation survives switching panels and reloads (decisions 75, 76); browser tests for both
- [x] Phase 2: visit counter (GoatCounter, counts and countries only; decisions 77 to 79); unit and browser tests
- [x] Phase 3: supernodal LDLᵀ and a WebAssembly kernel (decisions 80 to 86); nested dissection; kernel choice and fallback; all benchmarks and the cross-check on three kernels
- [x] Phase 4: co-rotational 3D frames, two-node springs, nodal point masses (decisions 87 to 93); benchmarks B29–B33; monitored node in the nonlinear analysis
- [x] Phase 5: plastic hinges and pushover (decisions 94 to 103); benchmarks B34–B38; OpenSeesPy cross-check of B37; pushover example
- [x] Phase 6: response spectrum and linear time history (decisions 104 to 110); benchmarks B39–B42; Plot component; seismic example
- [ ] Phase 7: documentation and release


## 16 Version 0.7.0: OpenRouter sign-in, autosave, AI label, model bench, demo animations (requested)

- [x] Autosave: about 1 s after each change and on page hide; restore with Undo; Saving/Saved; File > Clear autosave
- [x] Provider choice: OpenRouter (sign in, default) or Anthropic (own key, unchanged)
- [x] OpenRouter OAuth PKCE in the browser; key in memory, optional "Stay signed in"; usage link; sign out
- [x] American image-reading models only, enforced in code; live model list with prices; tool calls or JSON mode
- [x] "AI Assistant" label, sparkle icon, AI badge, provider and model in the panel, "AI can make mistakes" line, privacy note
- [x] Model test bench at ?dev=1 with CSV export
- [x] Handwritten sketches (SVG and PNG) and the demo recorder (live capture, honest replay)
- [x] Demo GIFs in the README: dropped, with the recorder (0.8.1)
- [x] Sign-in tested against the real OpenRouter (2026-12-20): sign-in worked, but every free model failed for provider-side reasons

## 17 Version 0.8.0: Anthropic key only (requested)

- [x] Remove the OpenRouter provider, sign-in, model list, availability checks and the ?dev=1 bench
- [x] Delete OpenRouter data left in the browser at start-up
- [x] Keep autosave, the AI Assistant label and the demo sketches (the recorder was removed in 0.8.1)

## 18 Version 0.9.0: clearer components, no overlaps, minimap drag (requested)

- [x] Icon in the middle and full port names, with a View menu choice of four settings
- [x] No overlapping components in any example, template or benchmark, in any setting; Edit > Spread out overlapping components
- [x] Minimap: drag the view rectangle, click to jump, keep dragging
- [x] Remove the demo recorder

## 19 Version 0.10.0: Gemini Nano and clearer AI instructions (requested)

- [x] Clearer system prompt for Claude, with every component by category
- [x] Gemini Nano as a second model: size and speed stated, download only from a click
- [x] Basic mode: a form the user checks, built and solved by plain code
- [x] Units and missed phrases handled in code; measured on Sam's PC (54 of 60)

## 20 Version 0.11.0: Gemini Nano follow-ups, tables and formulas in chat (requested)

- [x] Build at once and show what was read and assumed in a table
- [x] Follow-up messages change the model, as with Claude; measured on Sam's PC (107 of 108)
- [x] Edit the values and rebuild; undo restores the previous model
- [x] Markdown tables and LaTeX in chat replies, safely

## 21 Version 0.12.0: Gemini Nano reads sketches better (requested)

- [x] Random hand sketches with known answers; a tuning set and a held-out set
- [x] Two short questions and code rules; held-out 16 of 48 against 5 of 48
- [x] Fixed-pinned beams; follow-up fixes from Sam's screenshot
- [ ] Truss panels and frame counts from a sketch (the model cannot count them)

## 22 Version 0.13.0: interface sweep (requested)

- [x] Remove Render
- [x] 3D view bars, ribbon with names, icons, start screen, side panel, phone layout
- [x] Groups apart in all generated graphs; hidden chord loads made visible
- [x] Tests from 1920 px down to a phone

## 23 Version 0.14.0: Nodal on a phone, Claude 5.6 (requested)

- [x] Opus 5.6 and Sonnet 5.6 in the model list; reasoning passed back within a turn
- [x] Phone interface: Model, Graph, New, Assistant, More; panel, touch, wiring from lists
- [x] Home Screen app: icon, full screen, offline start, steps for each browser
- [x] Free reader for typed requests, tested on sentences written before it
- [x] Tests at iPhone size in Chrome and WebKit; walk-through in the iPhone simulator
- [ ] Try Opus 5.6 and Sonnet 5.6 with a real key; then decide on the default
- [ ] Try on a real iPhone (speed with large models, Home Screen steps on iOS 27)

## 24 Version 0.15.0: calculation report and influence lines (requested)

- [x] Calculation report as a PDF, with the code checks written out
- [x] Influence lines for frames and trusses, three benchmarks, comparison with load-by-load solutions
- [x] Remove the step-by-step stiffness method
- [x] Fix reactions and end forces at supports in rotated axes (B46)
- [x] Moving loads (trains of axles) on top of the influence lines (0.16.0)
- [ ] Rotated supports in the nonlinear analysis (it warns and uses global axes)

## 25 Version 0.16.0: buildings, design, bridges, nonlinear analysis, solids, stages (requested)

- [x] Rigid diaphragms, mass source, story results, ASCE 7 seismic and wind loads; benchmarks B47–B56
- [x] Fiber sections, dampers, isolators, gaps; nonlinear static and time history; benchmarks B57–B72
- [x] Steel design by AISC 360-22, direct analysis, concrete beams and columns by ACI 318-19; benchmarks B73–B86
- [x] Moving loads (HL-93) and prestressing tendons; benchmarks B87–B96
- [x] Solid elements, staged construction, creep and shrinkage; benchmarks B97–B110
- [x] Slack one-way members in second-order and direct analysis
- [x] Corrections to results of earlier versions, and a public list of known issues
- [x] Ribbon with groups that open, tabs Data, Loads, Analysis, Results and Design; solid symbols in animations
- [x] Tour with a frame, an animated mode, the assistant and a guide to an Anthropic key
- [~] Multi-core solving, and the OpenSees export with a comparison on random models: on their own branches, to be merged
- [ ] Comparison of the nonlinear analyses with laboratory tests
- [ ] Checks against the text of ASCE 7, AASHTO LRFD and EN 1992-1-1 themselves (secondary sources so far)
- [ ] Large displacements of shells and solids; prestress in analyses with geometric stiffness
- [ ] Rotated supports for frames with large displacements (still open from 0.15.0)
