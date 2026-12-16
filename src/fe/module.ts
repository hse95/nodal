/**
 * The solver as a stand-alone module, for use outside the Nodal app (for example by Nodal XR).
 * `npm run solver` bundles this file into dist-solver/nodal-solver.js: one plain ES module with no
 * dependencies. Nothing here adds to or changes the solver; it only re-exports what already exists.
 * SI units throughout (m, N, Pa); global Z is up.
 *
 * Solver kernel: call `await initSolver()` once before solving to load the WebAssembly kernel (about 10 kB,
 * included in this file). Without it, or where WebAssembly is unavailable, the TypeScript kernel is used:
 * same results, slower on large models. `solverKernel.choice` selects a kernel explicitly.
 */
export { loadWasmKernel as initSolver, wasmReady, wasmMemoryBytes } from './wasm';
export { solverKernel, KERNEL_NAMES } from './factor';
export type { Kernel } from './factor';
export { v } from '../geom/vec';
export type { V3 } from '../geom/vec';
export { material, MATERIAL_PRESETS, secRect, secRectHollow, secCircle, secTube, secI, secChannel, secAngle, secGeneric, buildModel, memberAxes, nodeXYZ, nodeCount } from './model';
export type { Material, Section, FEModel, BeamPart, SupportPart, LoadPart } from './model';
export { beam, beamChain, support, pointLoad, lineLoad, gravityLoad, combo } from './parts';
export { solveStatic, runAnalysis, checkModel, ModelError } from './analysis';
export type { FEResult, CaseResult } from './system';
export { nearestNode, nodeDisp, nodeReaction, memberForces, memberStations, memberDeflected, maxDisplacement, kinOf } from './post';
