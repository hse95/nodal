# Third-party licenses

Nodal's own code is released under the MIT license (see `LICENSE`). It depends on the open-source packages below. All of them permit redistribution as part of a public web application.

## Shipped with the app

| Package | Version | License | Used for | How it is loaded |
|---|---|---|---|---|
| [solid-js](https://github.com/solidjs/solid) | 1.9 | MIT | user interface | bundled in the main script |
| [three](https://github.com/mrdoob/three.js) | 0.170 | MIT | 3D viewport (WebGL2), orbit controls | bundled in the main script |
| [katex](https://github.com/KaTeX/KaTeX) | 0.16 | MIT (code), SIL OFL 1.1 (its math fonts) | typeset formulas in panels, notes, expressions and the verification table | separate script, style sheet and fonts, downloaded only when the first formula is shown |
| [manifold-3d](https://github.com/elalish/manifold) | 3.5 | Apache-2.0 | solid and mesh booleans | WebAssembly module, downloaded only when a boolean component first runs |
| [rhino3dm](https://github.com/mcneel/rhino3dm) | 8.35 | MIT | reading and writing .3dm files | WebAssembly module, downloaded only on the first 3DM import or export |

Apache-2.0 notice for manifold-3d: Copyright the Manifold Authors. Licensed under the Apache License, Version 2.0; a copy of the license is at <https://www.apache.org/licenses/LICENSE-2.0>. Nodal uses the unmodified package from npm.

rhino3dm is the MIT-licensed JavaScript/WebAssembly build of the openNURBS toolkit by Robert McNeel & Associates.

## LGPL components

**None.** The build brief allowed OpenCascade (LGPL-2.1 with exception, through opencascade.js) for B-rep modeling. It is not included in this version (see `DECISIONS.md`), so no LGPL code is distributed with Nodal. If it is added later it must stay a separately loaded, replaceable WebAssembly module, and this file must say so.

## Added in version 0.5.0

| Package or data | Use | License |
|---|---|---|
| three.js example modules (RoomEnvironment, EffectComposer, GTAOPass, OutputPass, GLTFExporter) | Lighting, ambient occlusion, glTF export | MIT |
| AISC shape dimensions and properties: W and rectangular HSS (from version 0.5.0), S, M, HP, C, MC, WT, MT, ST, L, round HSS and pipe (from version 0.16.0). Values of the AISC Shapes Database as distributed with the [steelpy](https://pypi.org/project/steelpy/) package 1.1.1, which names version 16.0 of the database and the 16th edition of the Manual | AISC Shape, Steel Design and the steel checks | steelpy: Apache-2.0 (its `license.txt` is the plain text of the Apache License 2.0, a copy of which is at <https://www.apache.org/licenses/LICENSE-2.0>; there is no NOTICE file). Only numbers were taken, no code; they are stored in another form in `src/data/aisc.ts` and `src/data/aisc-more.ts`, without Pipe20XS. The tests compare them with formulas for the dimensions. The values are published by the American Institute of Steel Construction; check them against the current Steel Construction Manual. |

## Loaded at run time from its own site, not shipped

| Script | Version | License | Used for | How it is loaded |
|---|---|---|---|---|
| [GoatCounter count.js](https://www.goatcounter.com/help/js) | v5, pinned with its integrity hash | ISC (the script; the GoatCounter server is EUPL-1.2) | counting page views (see the README, "Your data") | from `https://gc.zgo.at/count.v5.js` after the page has loaded, on the live site only; never bundled. An identical copy is kept in `e2e/fixtures/` so the browser tests never contact GoatCounter. |

## Development and test tools (not shipped)

| Package | License |
|---|---|
| vite, vite-plugin-solid, vitest, tsx, @types/three, @types/node | MIT |
| typescript, @playwright/test | Apache-2.0 |
| esbuild (bundles `npm run solver`) | MIT |
| Clang/LLVM 18 with wasm-ld (compiles `src/fe/kernel/kernel.c` to WebAssembly with `npm run wasm`; only the compiled kernel is shipped, which contains no LLVM code: it is freestanding, without libc or compiler runtime, and uses the SIMD intrinsics header `wasm_simd128.h` inline) | Apache-2.0 with LLVM exception |

## Added in version 0.7.0

| Item | Version | License | Used for | Where |
|---|---|---|---|---|
| [Caveat](https://github.com/googlefonts/caveat) font (via @fontsource/caveat) | 5.3.1 | SIL Open Font License 1.1 (`docs/demo/fonts/OFL.txt`) | the handwritten labels of the two demo sketches | `docs/demo/fonts/` and embedded in `docs/demo/sketch-*.svg`; not part of the app |

No new packages are shipped with the app in 0.7.0.

## Algorithms re-implemented from the literature

No third-party source code was copied. The following were written for Nodal from the cited publications: sparse LDLᵀ factorization after T. A. Davis (2005); NURBS algorithms after Piegl & Tiller (1997); the MITC4, DKT and incompatible-mode elements after their original papers. Full references are in `docs/theory-manual.md`; the co-rotational beam after Crisfield (1990) and Battini & Pacoste (2002); the event-to-event plastic hinge analysis after Jennings & Majid (1965); the solid elements, fiber elements, links, creep solution and moving loads of 0.16.0 after the papers named in their sections.

Nodal does not contain code, documentation, icons or branding from Grasshopper, Rhino, Karamba3D, Kangaroo, SAP2000, ETABS, OpenSees or any other product. Component names and descriptions are Nodal's own.

## Optional cross-check tool, not part of Nodal

| Tool | Licence | Used by |
|---|---|---|
| OpenSeesPy 3.8 | Free for research, education and internal use; commercial redistribution of software that imports it needs a licence from its authors (see its LICENSE.md) | the Python scripts in `scripts/crosscheck` only, run by hand to produce the numbers stored in `tests/fixtures/opensees-*.json`, `tests/fixtures/nonlinear-opensees.json` and the benchmarks B56 and B86. It is not a dependency of Nodal, not installed by `npm`, not used by the app, the build or CI, and not shipped. The stored files hold only computed numbers. |

## Sample files used by the tests

Not part of the app. They lie in `tests/blind/import/files`.

- `download_bSI_Building-Structural_ifc2x3.ifc`, `download_bSI_Building-Structural_ifc4x3.ifc`: buildingSMART Sample-Test-Files, © buildingSMART International Ltd., [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), https://github.com/buildingSMART/Sample-Test-Files, unchanged.
- `download_ezdxf_3dface.dxf`, `download_ezdxf_Minimal_DXF_AC1009.dxf`: ezdxf, © Manfred Moitzi, MIT license, https://github.com/mozman/ezdxf, unchanged.
