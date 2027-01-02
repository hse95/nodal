/**
 * Analyses: model checks, linear static, second-order (P-Delta and P-delta),
 * linear buckling, modal, and geometrically nonlinear cable analysis.
 * Everything here is synchronous and DOM-free so it runs unchanged inside a
 * Web Worker (the app) and in Node (tests and CI).
 */
import { FEModel, nodeXYZ, nodeCount } from './model';
import { badModel, badResult } from './finite';
import { memberForces, memberDeflected, kinOf } from './post';
import { plan, divide, joinCase, joinMode, divisionNote, tooCoarse, unitRatio, compression, FIRST, HIGHER, COROT, byRatio, byMoment, axialForce, axialChange, slopeChange, bowRatio, bowPieces, TURN, manyPieces, wantsMore } from './refine';
import { FESystem, FEResult, CaseResult, CaseLoads, ModeResult, ModelError, superpose, now } from './system';
import { SymCSC, Factor, jacobiEigen, denseCholesky } from './sparse';
import { add, dist, dot, mul, sub, v, V3 } from '../geom/vec';
import { CorotElement, corotForces, corotTangent, localK7, expSO3, mm } from './corot';
import { matVec, endForces } from './beam';
import type { Mat } from './beam';
import { turnFloor, floorStiffness, heldReactions } from './constraints';
import { solvePushover } from './pushover';
import { solveSpectrumSteps, solveHistorySteps } from './dynamics';
import { runSerial, runParts, definePart, solveAll, Steps } from './parallel';
import { fronts } from './fronts';
import { IterativeFactor } from './multigrid';
import { solveStaged, StageDef } from './staged';
import { solveNLStatic, solveNLHistory } from './nonlinear';
import type { NLOptions } from './nonlinear';
import { solveTwistBuckling } from '../stability/frame';
import { afterBuckling, modesOf } from '../stability/checks';

export interface AnalysisOptions {
  kind: 'static' | 'second-order' | 'buckling' | 'modal' | 'nonlinear' | 'pushover' | 'spectrum' | 'history' | 'staged' | 'nl-static' | 'nl-history';
  /** Nonlinear static ('nl-static') and nonlinear time history ('nl-history') analysis with fiber sections and links: see nonlinear.ts. */
  nl?: NLOptions;
  /** Buckling with the twist and warping of frame members (stability/frame.ts). Missing = bending and sway only. */
  twist?: { loadHeight?: number; warpEnds?: 0 | 1 | 2; pieces?: number };
  /** Load case or combination used by second-order, buckling and nonlinear runs ('' = every combination, or every case when there are none). */
  loadSet?: string;
  modes?: number;
  consistentMass?: boolean;
  tol?: number;
  maxIter?: number;
  steps?: number;
  arcLength?: boolean;
  /** Second-order, buckling and nonlinear: keep the elements as they are, without dividing members in compression. For comparisons with another program on the same mesh. */
  asDrawn?: boolean;
  /** Nonlinear: a displacement to record along the load path (node index and DOF 0..5), as a third column of `path`. */
  monitor?: { node: number; dof: number };
  /** Pushover: gravity load set applied first, lateral pattern (uniform, triangular, mode, or a load set name), direction ("x", "-y", …), control node, target displacement of the control node, smallest tangent stiffness as a fraction of the initial one, P-Δ from the gravity axial forces, and the largest number of steps. */
  gravity?: string; pattern?: string; direction?: string; control?: number; target?: number; minStiffness?: number; pDelta?: boolean; maxSteps?: number;
  /** Response spectrum: modal combination, damping ratio (CQC and time history), scale factor on Sa, ASCE 7-16 parameters (g, g, s) or a table of (period, Sa in g). */
  combination?: 'SRSS' | 'CQC'; damping?: number; scale?: number; SDS?: number; SD1?: number; TL?: number; table?: number[][];
  /** Time history: record rows (time, value), input ("ground" for a ground acceleration in g, or a load set scaled by the record), time step, duration, Rayleigh periods, number of stored frames. */
  record?: number[][]; input?: string; dt?: number; duration?: number; periodA?: number; periodB?: number; frames?: number;
  /** Staged construction: the stages, new nodes on the tangent of the deformed structure, creep and shrinkage on or off, time steps per decade, and results stored within each stage. */
  stages?: StageDef[]; tangent?: boolean; creep?: boolean; shrinkage?: boolean; stepsPerDecade?: number; snapshots?: number;
}

// ---- model checks ---------------------------------------------------------------
/** Checks that can be made before any matrix is built. Throws ModelError for fatal problems; returns warnings. */
export function checkModel(m: FEModel, opt?: unknown): string[] {
  const warn: string[] = [], bad = badModel(m, opt);
  if (bad) throw new ModelError(bad);
  const nn = nodeCount(m);
  if (m.beams.length + m.shells.length + (m.springs ?? []).length + (m.solids ?? []).length + (m.links ?? []).length === 0) throw new ModelError('The model has no elements. Connect line, shell or spring elements to the Assemble component.');
  if (m.supports.length === 0) throw new ModelError('The model has no supports, so it can move freely. Add at least one Support component.');
  const zero = m.beams.filter(b => b.n[0] === b.n[1]);
  if (zero.length) throw new ModelError(`${zero.length} line element(s) have zero length (start and end merge into one node), e.g. element "${zero[0].id}". Remove them or reduce the merge tolerance.`);
  const badShell = m.shells.filter(s => new Set(s.n).size !== s.n.length);
  if (badShell.length) throw new ModelError(`${badShell.length} shell element(s) are degenerate (two corners merge into one node), e.g. "${badShell[0].id}". Use a finer merge tolerance or a cleaner mesh.`);
  warn.push(...checkSolids(m));
  m.materials.forEach(mat => { if (!(mat.E > 0) || !(mat.G > 0)) throw new ModelError(`Material "${mat.name}" needs a positive Young's modulus and shear modulus.`); });
  for (const b of m.beams) {
    const s = m.sections[b.sec];
    if (!s || !(s.A > 0)) throw new ModelError(`Element "${b.id}" has no valid cross-section (area must be positive).`);
    if (b.type === 'beam' && (!(s.Iy > 0) || !(s.Iz > 0) || !(s.J > 0))) throw new ModelError(`Section "${s.name}" on element "${b.id}" needs positive Iy, Iz and J to act as a beam. Use a truss member if only axial stiffness is wanted.`);
  }
  for (const s of m.shells) if (!(s.t > 0)) throw new ModelError(`Shell element "${s.id}" needs a positive thickness.`);
  const seen = new Map<string, number>();
  let dup = 0;
  for (const b of m.beams) { const key = b.n[0] < b.n[1] ? `${b.n[0]}_${b.n[1]}` : `${b.n[1]}_${b.n[0]}`; seen.set(key, (seen.get(key) ?? 0) + 1); }
  for (const c of seen.values()) if (c > 1) dup += c - 1;
  for (const s of m.shells) { const key = 's' + [...s.n].sort((a, b) => a - b).join('_'); const c = (seen.get(key) ?? 0) + 1; seen.set(key, c); if (c > 1) dup++; }
  if (dup) warn.push(`${dup} duplicate element(s) share exactly the same nodes as another element. Their stiffness is counted twice.`);
  // Connectivity: every separate part needs at least one support.
  const parent = Int32Array.from({ length: nn }, (_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a: number, b: number) => { parent[find(a)] = find(b); };
  for (const b of m.beams) union(b.n[0], b.n[1]);
  for (const s of m.shells) for (let i = 1; i < s.n.length; i++) union(s.n[0], s.n[i]);
  for (const k of m.springs ?? []) union(k.n[0], k.n[1]);
  for (const k of m.links ?? []) union(k.n[0], k.n[1]);
  for (const s of m.solids ?? []) for (let i = 1; i < s.n.length; i++) union(s.n[0], s.n[i]);
  for (const d of m.diaphragms ?? []) for (const s of d.slaves) union(d.master, s);
  for (const c of m.couplings ?? []) for (const [i, l] of c.terms) for (const [d] of l) union(Math.floor(i / 6), Math.floor(d / 6));
  const supported = new Set(m.supports.map(s => find(s.node)));
  const roots = new Set<number>();
  for (let i = 0; i < nn; i++) roots.add(find(i));
  for (const r of roots) if (!supported.has(r)) {
    const p = nodeXYZ(m, r);
    throw new ModelError(`The model has ${roots.size} separate parts and the part containing the node at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}) has no support. Elements that should meet may be missing each other: check the geometry or increase the merge tolerance.`);
  }
  if (roots.size > 1) warn.push(`The model consists of ${roots.size} separate parts that are not connected to each other.`);
  return warn;
}

/** Checks of solid elements: degenerate elements, stiff tetrahedra, and members or shells that end on a solid. */
function checkSolids(m: FEModel): string[] {
  const solids = m.solids ?? [], warn: string[] = [];
  if (!solids.length) return warn;
  const bad = solids.filter(s => new Set(s.n).size !== s.n.length);
  if (bad.length) throw new ModelError(`${bad.length} solid element(s) are degenerate (two corners merge into one node), e.g. "${bad[0].id}". Use a finer merge tolerance, or give a wedge by its 6 corners and a tetrahedron by its 4 corners.`);
  const seen = new Set<string>(); let dup = 0;
  for (const s of solids) { const key = [...s.n].sort((a, b) => a - b).join(); if (seen.has(key)) dup++; seen.add(key); }
  if (dup) warn.push(`${dup} duplicate solid element(s) share exactly the same nodes as another solid. Their stiffness is counted twice.`);
  for (const i of new Set(solids.map(s => s.mat))) { const t = m.materials[i], G = t.E / (2 * (1 + t.nu)); if (Math.abs(t.G - G) > 0.02 * G) warn.push(`Solid elements are isotropic: for "${t.name}" they use G = E/(2(1+ν)), not the shear modulus of the material.`); }
  for (const i of new Set(solids.map(s => s.mat))) { const t = m.materials[i]; if (t.nu > 0.49) warn.push(`"${t.name}" is almost incompressible (Poisson's ratio ${t.nu}). Displacements and von Mises stresses stay usable, but the mean stress, and with it the normal and principal stresses, jumps between the elements and can be far off. The estimated error does not show it. Use 0.49 or less.`); }
  const t4 = solids.filter(s => s.n.length === 4).length;
  if (t4) warn.push(`${t4} solid element(s) are 4-node tetrahedra. They have constant strain and are much too stiff in bending: use hexahedra, or quadratic (10-node) tetrahedra.`);
  // Solids give nodes no rotational stiffness, so a member or shell that touches them at isolated nodes can turn there.
  const onSolid = new Set(solids.flatMap(s => s.n)), held = new Set(m.supports.filter(s => s.fix[3] && s.fix[4] && s.fix[5]).map(s => s.node)), touch = new Map<number, number>(), join = new Set<number>();
  for (const b of m.beams) { if (b.type !== 'beam') continue; for (const n of b.n) touch.set(n, (touch.get(n) ?? 0) + 1); if (onSolid.has(b.n[0]) && onSolid.has(b.n[1])) { join.add(b.n[0]); join.add(b.n[1]); } }
  const ends = [...touch].filter(([n, k]) => k === 1 && onSolid.has(n) && !join.has(n) && !held.has(n));
  if (ends.length) { const p = nodeXYZ(m, ends[0][0]); warn.push(`${ends.length} member end(s) meet a solid at a single node, e.g. at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}). A solid has no rotations, so the member is hinged there. To pass a moment, continue the member into the solid along its nodes.`); }
  const edge = m.shells.some(s => { const k = s.n.filter(n => onSolid.has(n)).length; return k > 0 && k < s.n.length && !s.n.some(n => held.has(n)); });
  if (edge && !m.shells.some(s => s.n.every(n => onSolid.has(n)))) warn.push('Shell elements meet solids along an edge. A solid has no rotations, so the shell is hinged there. To pass a moment, continue the shell into or over the solid by at least one element.');
  return warn;
}

const axialOf = (c: CaseResult, nb: number): Float64Array => { const N = new Float64Array(nb); for (let e = 0; e < nb; e++) N[e] = (c.beamQ[12 * e + 6] - c.beamQ[12 * e]) / 2; return N; };

/**
 * A tendon inside a member follows the deflected member: its tension P and the compression P it puts on the concrete have opposite geometric
 * stiffness, which add up to zero. As external loads the tendon forces would leave only the compression, so analyses with geometric stiffness refuse them.
 */
export function refuseTendons(m: FEModel, names: string[]): void {
  const held = new Set(m.loads.filter(l => l.tendon).map(l => l.lc));
  for (const name of held.size ? names : []) {
    const lc = m.cases.indexOf(name), c = m.combos.find(x => x.name === name);
    if (lc >= 0 ? held.has(lc) : c?.factors.some((f, i) => f !== 0 && held.has(i))) throw new ModelError(`Load set "${name}" contains tendon forces. They would act like an external compression in this analysis, but a tendon inside the member follows its deflection and causes no P-Δ effect and no buckling. Choose a load case or combination without the tendon, and take the effect of the prestress from Linear Static.`);
  }
}
/** Load sets to analyze one at a time: named set, else all combinations, else all cases. */
function loadSets(sys: FESystem, loads: CaseLoads[], name?: string): { name: string; loads: CaseLoads }[] {
  const m = sys.model;
  const all = [...m.cases.map((n, i) => ({ name: n, loads: loads[i] })), ...m.combos.map(c => ({ name: c.name, loads: sys.combine(loads, c.factors) }))];
  if (name) {
    const hit = all.find(s => s.name === name);
    if (!hit) throw new ModelError(`Load case or combination "${name}" is not in the model. Available: ${all.map(s => s.name).join(', ')}.`);
    return [hit];
  }
  return m.combos.length ? all.slice(m.cases.length) : all;
}

// ---- linear static ----------------------------------------------------------------
/** Effective pretension of a cable: explicit pretension plus the force implied by an unstressed-length factor. */
function addPretension(sys: FESystem, c: CaseLoads, scale?: Float64Array): CaseLoads {
  const out: CaseLoads = { F: Float64Array.from(c.F), feq: Float64Array.from(c.feq), w: c.w, sT: c.sT };
  sys.model.beams.forEach((_b, e) => {
    let pre = sys.effPre(e);
    if (scale && scale[e] !== 1) {
      // A slack member has neither pretension nor the restraint force of a temperature change; its line loads still act on the nodes.
      const o = 12 * e, w = c.w;
      pre = (c.feq[o + 6] - c.feq[o] - sys.kin[e].L * (w[6 * e + 3] - w[6 * e]) / 6) / 2;
    }
    if (pre === 0) return;
    const f = new Array<number>(12).fill(0); f[0] = pre; f[6] = -pre;
    out.feq[12 * e] += pre; out.feq[12 * e + 6] -= pre;
    const B = sys.B[e], dofs = sys.elementDofs(e);
    for (let j = 0; j < 12; j++) out.F[dofs[j]] += B[0][j] * f[0] + B[6][j] * f[6];
  });
  return out;
}
const SLACK = 1e-9;
/** Displacements of a result in solver axes. */
const solverDisp = (sys: FESystem, c: CaseResult): Float64Array => { const u = Float64Array.from(c.u); sys.toSolverAxes(u); return u; };
/** Switch every tension-/compression-only member on or off by the axial force it would carry if it were active. True when any of them changed. */
function updateActive(sys: FESystem, u: Float64Array, base: CaseLoads, scale: Float64Array): boolean {
  let changed = false;
  for (const e of sys.unilateral) {
    const b = sys.model.beams[e], kin = sys.kin[e], dofs = sys.elementDofs(e);
    let ext = 0;
    for (let j = 0; j < 12; j++) ext += (sys.B[e][6][j] - sys.B[e][0][j]) * u[dofs[j]];
    const N = kin.k[0][0] * ext + sys.effPre(e) - (base.feq[12 * e + 6] - base.feq[12 * e]) / 2;
    const want = b.type === 'compression' ? N < 0 : N > 0;
    if (want !== (scale[e] === 1)) { scale[e] = want ? 1 : SLACK; changed = true; }
  }
  return changed;
}
/** Element stiffness with the slack members taken down. */
const scaledStiffness = (sys: FESystem, scale?: Float64Array) => (e: number): Mat => (scale && e < sys.nb && scale[e] !== 1 ? sys.Ke[e].map(r => r.map(x => x * scale[e])) : sys.Ke[e]);
/** One load set with tension-/compression-only members: iterate on the set of active members. */
function solveUnilateral(sys: FESystem, name: string, base: CaseLoads, maxIter = 60): CaseResult {
  const scale = new Float64Array(sys.nb).fill(1);
  let last: { u: Float64Array; loads: CaseLoads } | null = null, it = 0;
  for (it = 1; it <= maxIter; it++) {
    const loads = addPretension(sys, base, scale);
    const f = sys.factor(sys.assembleK(scale), 'With the slack members removed, the structure');
    // The movement of a support reaches the structure only through members that are not slack.
    const u = sys.expand(f.solve(sys.rhs(loads.F, scaledStiffness(sys, scale))));
    f.dispose?.();
    last = { u, loads };
    if (!updateActive(sys, u, base, scale)) break;
  }
  const res = sys.recover(name, last!.u, last!.loads, { scale, iterations: Math.min(it, maxIter) }); if (it > maxIter) res.partial = 'not settled';
  return res;
}

/** What one part of an analysis (a load set) returns: its result, and the warnings made on the way. */
interface SetResult { c: CaseResult; messages: string[]; path?: number[][] }
/** Run one load set and take its warnings out of the system's list, so that they can be added in the order of the sets wherever they were made. */
function oneSet(sys: FESystem, run: () => CaseResult): SetResult { const n = sys.messages.length, c = run(); return { c, messages: sys.messages.splice(n) }; }
const gatherSets = (sys: FESystem, rs: SetResult[]): CaseResult[] => rs.map(r => { sys.messages.push(...r.messages); return r.c; });
/** Rough memory of a system and one factor in a helper. */
const helperBytes = (sys: FESystem, K: SymCSC): number => 1e7 + 6000 * sys.nb + 17000 * (sys.ns + sys.nv) + 40 * K.nnz + 10 * fronts(K).stored;
/** Load sets are dealt out to helpers unless each helper would need more memory than this; then each matrix is factored on several cores instead. */
const SHARE_SETS = 3e8;

function staticSets(sys: FESystem, loads: CaseLoads[]): { name: string; loads: CaseLoads }[] {
  const m = sys.model;
  return [...m.cases.map((n, i) => ({ name: n, loads: loads[i] })), ...m.combos.map(c => ({ name: c.name, loads: sys.combine(loads, c.factors) }))];
}
const UNILATERAL_SET = definePart('unilateral-set', ({ model }: { model: FEModel }) => {
  const sys = new FESystem(model), sets = staticSets(sys, sys.buildLoads(false));
  return (i: number) => oneSet(sys, () => solveUnilateral(sys, sets[i].name, sets[i].loads));
});

export const solveStatic = (model: FEModel, cancelled?: () => boolean): FEResult => runSerial(solveStaticSteps(model, cancelled));
export function* solveStaticSteps(model: FEModel, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), warn = checkModel(model);
  const sys = new FESystem(model, cancelled);
  sys.messages.push(...warn);
  const loads = sys.buildLoads(false);
  let cases: CaseResult[];
  if (sys.unilateral.length === 0) {
    const f = yield* sys.factorP(sys.assembleK());
    const ts = now();
    // Support movements belong to the supports, not to a load case: they act in full, once, in every case and combination. Adding up
    // the cases would multiply them by the sum of the factors, so combinations are then solved on their own.
    const moved = sys.presc.some(x => x !== 0), sets = moved ? staticSets(sys, loads) : loads.map((c, i) => ({ name: model.cases[i], loads: c }));
    cases = solveAll(f, sets.map(s => sys.rhs(s.loads.F))).map((x, i) => sys.recover(sets[i].name, sys.expand(x), sets[i].loads));
    if (!moved) for (const cb of model.combos) cases.push(superpose(cb.name, cases.slice(0, model.cases.length), cb.factors));
    sys.stats.tSolve = now() - ts;
  } else {
    // Unilateral members make the problem nonlinear, so superposition is not valid: each set is solved on its own.
    const sets = staticSets(sys, loads);
    cases = gatherSets(sys, yield* runParts(UNILATERAL_SET, { model }, sets.map((_, i) => i), i => oneSet(sys, () => solveUnilateral(sys, sets[i].name, sets[i].loads)), { bytes: helperBytes(sys, sys.pattern) }));
    sys.notes.push('The model contains tension-only, compression-only or cable members: every load case and combination was solved separately (no superposition).');
  }
  if (sys.stats.inactiveDofs) sys.notes.push(`${sys.stats.inactiveDofs} degrees of freedom without any stiffness (e.g. rotations at pure truss nodes) were switched off automatically.`);
  for (const c of cases) if (!(c.equilibrium.relError <= 1e-6)) sys.messages.push(`Load set "${c.name}": equilibrium check is off by ${(c.equilibrium.relError * 100).toExponential(2)} %. The model may be ill-conditioned.`);
  const out = sys.finish('static', cases, [], t0); markPartial(out); return out;
}

// ---- second-order -------------------------------------------------------------------
/** What K + Kg does not contain for frame members (localGeometric in beam.ts). */
export const NO_TORSIONAL_BUCKLING = 'Torsional, flexural-torsional and lateral-torsional buckling of single frame members are not found by this analysis (the elements have no warping stiffness). The design checks cover them: AISC 360, E4 and F2 to F10.';
/** What the buckling analysis without its option says about modes with twist. */
export const TWIST_IS_OFF = 'Modes in which members twist were not searched: the first factor of a slender open section, or of a beam without lateral support, can be lower than the one shown. Turn on "Warping and Twist" in Buckling Analysis to find them.';
const noteTorsion = (sys: FESystem) => { if (sys.model.beams.some(b => b.type === 'beam')) sys.notes.push(NO_TORSIONAL_BUCKLING); };
/**
 * Second-order elastic analysis: K + Kg(N) is re-formed with the current
 * member axial forces (and shell membrane forces) until the displacements
 * stop changing. Because Kg is the consistent matrix built on cubic shape
 * functions it captures both sway (P-Delta) and member-curvature (P-delta)
 * effects; the latter improves with more elements per member.
 */
const SECOND_ORDER_SET = definePart('second-order-set', ({ model, opt }: { model: FEModel; opt: AnalysisOptions }) => {
  const sys = new FESystem(model), K = sys.assembleK(), sets = loadSets(sys, sys.buildLoads(true), opt.loadSet);
  return ({ i, x0 }: { i: number; x0: Float64Array }) => oneSet(sys, () => runSerial(secondOrderSet(sys, K, x0, sets[i], opt)));
});
const SECOND_ORDER_ONE_WAY = definePart('second-order-one-way', ({ model, opt }: { model: FEModel; opt: AnalysisOptions }) => {
  const sys = new FESystem(model), sets = loadSets(sys, sys.buildLoads(false), opt.loadSet);
  return (i: number) => oneSet(sys, () => runSerial(secondOrderOneWay(sys, sets[i], opt)));
});
export const solveSecondOrder = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveSecondOrderSteps(model, opt, cancelled));
export function* solveSecondOrderSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  return yield* onDivided(model, opt, cancelled, secondOrderOf);
}
/** Distance of the middle of a deflected element from the line between its ends, along its local y and z. */
function bowOf(m: FEModel, c: CaseResult, e: number): [number, number] {
  const f = kinOf(m, e).R, [d0, d, d1] = [0, 0.5, 1].map(t => memberDeflected(m, c, e, t)), w = sub(d, mul(add(d0, d1), 0.5));
  return [dot(w, v(f[3], f[4], f[5])), dot(w, v(f[6], f[7], f[8]))];
}

/**
 * Runs an analysis with the members in compression divided into shorter elements where that matters (refine.ts). The axial
 * forces that decide come from a linear analysis of the undivided model; where there is none (a cable structure that is only
 * stable under tension), all frame members are divided.
 */
function* onDivided(model: FEModel, opt: AnalysisOptions, cancelled: (() => boolean) | undefined, run: (m: FEModel, o: AnalysisOptions, c?: () => boolean) => Steps<FEResult>, count = byMoment, again = false): Steps<FEResult> {
  const warn = checkModel(model, opt);
  if (opt.asDrawn) return yield* run(model, opt, cancelled);
  const r = new Float64Array(model.beams.length), d = new Float64Array(model.beams.length);
  if (model.beams.some(b => b.type === 'beam')) {
    let st: FEResult | null = null;
    try { st = yield* solveStaticSteps({ ...model, loads: model.loads.filter(l => !l.tendon) }, cancelled); } catch (e) { if (cancelled?.()) throw e; }
    const sets = st ? st.cases.filter(c => !opt.loadSet || c.name === opt.loadSet) : [];
    model.beams.forEach((b, e) => { if (b.type === 'beam') r[e] = st ? Math.max(0, ...sets.map(c => Math.abs(axialForce(c, e)))) * unitRatio(model, e) : 1; if (b.type === 'beam' && st) d[e] = Math.max(0, ...sets.map(c => axialChange(c, e))) * unitRatio(model, e); });
  }
  let p = plan(model, r, d, count), pieces = p.some ? divide(model, p.n) : null, out = yield* run(pieces?.model ?? model, opt, cancelled);
  const joined = (): CaseResult[] => (pieces ? out.cases.map(c => joinCase(model, pieces!, c)) : out.cases);
  let cases = joined(), short = p.short ?? [], more = '';
  // The axial force of a linear analysis says nothing about a beam between fixed supports that hangs into tension, and nothing about large
  // rotations. The result itself does: where it asks for more pieces, the analysis is repeated.
  for (let pass = 0; again && pass < 6; pass++) {
    const least = new Float64Array(model.beams.length);
    model.beams.forEach((b, e) => {
      if (b.type !== 'beam') return;
      const full = cases.filter(c => !c.partial); if (!full.length) return;
      r[e] = Math.max(r[e], ...full.map(c => Math.abs(axialForce(c, e)) * unitRatio(model, e))); d[e] = Math.max(d[e], ...full.map(c => axialChange(c, e) * unitRatio(model, e)));
      const L = kinOf(model, e).L;
      for (const c of full) {
        const slope = Math.max(...[0, 0.5, 1].map(t => { const f = memberForces(model, c, e, t * L); return slopeChange(model, e, f[4], f[5]); }));
        least[e] = Math.max(least[e], slope / TURN, bowPieces(bowRatio(model, e, bowOf(model, c, e)), r[e]));
      }
    });
    const q = plan(model, r, d, count, p.n, least); short = q.short ?? []; if (!q.some) break;
    // A path followed by arc length can take another way on other elements, so there the user decides.
    if (opt.arcLength) { more = wantsMore(model, q.n, p.n, 'With Arc Length the analysis is not repeated by itself.'); break; }
    const was = { p, pieces, out, cases };
    p = q; pieces = divide(model, p.n); out = yield* run(pieces.model, opt, cancelled); cases = joined();
    // Stopped early: the first result stays, as a partial one, because its elements are too long. An unstable state is a finding of its own and is kept.
    const stopped = cases.map((c, i) => !!c.partial && c.partial !== 'unstable' && !was.cases[i].partial);
    if (stopped.some(Boolean)) { const reached = cases.map(c => c.reached); ({ p, pieces, out, cases } = was); stopped.forEach((s, i) => { if (s) { cases[i].partial = 'elements too long'; cases[i].reached = reached[i]; } }); more = wantsMore(model, q.n, p.n, 'The analysis with these pieces did not reach the full load in these load steps.'); break; }
  }
  // A case that the repeat could not carry to the full load becomes an error.
  out.cases = cases; if (again) markPartial(out);
  if (more) out.messages.push(more);
  if (!pieces) { if (p.left.length) out.messages.push(tooCoarse(model, p.left)); return out; }
  out.model = model; out.cases = cases;
  out.messages = [...new Set([...model.warnings, ...warn, ...out.messages])]; out.notes.unshift(divisionNote(model, p.n)); out.stats.divided = (pieces.model.nodes.length - model.nodes.length) / 3;
  if (p.left.length) out.messages.push(tooCoarse(model, p.left));
  if (short.length) out.messages.push(manyPieces(model, short));
  return out;
}
function* secondOrderOf(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), warn = checkModel(model, opt);
  const sys = new FESystem(model, cancelled);
  sys.messages.push(...warn);
  // Tension-only, compression-only and cable members: like in the static analysis, each load set finds its own set of
  // active members. The second-order iteration runs for a given set; then the sign of every one-way member is checked.
  const oneWay = sys.unilateral.length > 0, loads = sys.buildLoads(!oneWay), sets = loadSets(sys, loads, opt.loadSet);
  refuseTendons(model, sets.map(s => s.name));
  let cases: CaseResult[] = [];
  if (oneWay) {
    sys.notes.push('The model contains tension-only, compression-only or cable members: slack members were taken out for each load set.');
    const bytes = helperBytes(sys, sys.pattern);
    if (sets.length > 1 && bytes < SHARE_SETS) cases = gatherSets(sys, yield* runParts(SECOND_ORDER_ONE_WAY, { model, opt }, sets.map((_, i) => i), i => oneSet(sys, () => runSerial(secondOrderOneWay(sys, sets[i], opt))), { bytes }));
    else for (const set of sets) cases.push(yield* secondOrderOneWay(sys, set, opt));
  } else {
    // Linear solutions, the start of every iteration.
    const K = sys.assembleK(), f0 = yield* sys.factorP(K), items = solveAll(f0, sets.map(s => sys.rhs(s.loads.F))).map((x0, i) => ({ i, x0 }));
    f0.dispose?.();
    if (sets.length > 1 && helperBytes(sys, K) < SHARE_SETS) cases = gatherSets(sys, yield* runParts(SECOND_ORDER_SET, { model, opt }, items, ({ i, x0 }) => oneSet(sys, () => runSerial(secondOrderSet(sys, K, x0, sets[i], opt))), { bytes: helperBytes(sys, K) }));
    else for (const { i, x0 } of items) cases.push(yield* secondOrderSet(sys, K, x0, sets[i], opt));
  }
  noteTorsion(sys);
  const out = sys.finish('second-order', cases, [], t0); markPartial(out, 'The second-order iteration did not settle. The loads are probably close to the buckling load: run a Buckling Analysis.'); return out;
}
/** One load set with tension- or compression-only members: the iteration is repeated until the set of active members stays the same. */
function* secondOrderOneWay(sys: FESystem, set: { name: string; loads: CaseLoads }, opt: AnalysisOptions): Steps<CaseResult> {
  const scale = new Float64Array(sys.nb).fill(1), passes = 60;
  let res: CaseResult | null = null, k = 1;
  for (; k <= passes; k++) {
    const K = sys.assembleK(scale), f0 = yield* sys.factorP(K, 'With the slack members removed, the structure'), now = { name: set.name, loads: addPretension(sys, set.loads, scale) };
    const x0 = f0.solve(sys.rhs(now.loads.F, scaledStiffness(sys, scale)));
    f0.dispose?.();
    res = yield* secondOrderSet(sys, K, x0, now, opt, scale);
    if (!updateActive(sys, solverDisp(sys, res), set.loads, scale)) break;
  }
  if (k > passes) res!.partial = 'not settled';
  return res!;
}
/** The iteration for one load set; `scale` holds SLACK for the members that are out. */
function* secondOrderSet(sys: FESystem, K: SymCSC, x0: Float64Array, set: { name: string; loads: CaseLoads }, opt: AnalysisOptions, scale?: Float64Array): Steps<CaseResult> {
  const tol = opt.tol ?? 1e-8, maxIter = opt.maxIter ?? 50, moved = sys.presc.some(x => x !== 0), extra = scale ? { scale } : {}, stiffness = scaledStiffness(sys, scale);
  {
    let b = sys.rhs(set.loads.F, stiffness);
    let u = sys.expand(x0);
    let res = sys.recover(set.name, u, set.loads, extra), it = 0, converged = false;
    for (it = 1; it <= maxIter; it++) {
      const N = axialOf(res, sys.nb), shellN = res.shellS, now = { uS: u, loads: set.loads };
      const Kt = sys.addFloorK(K.axpy(1, sys.assembleKg(N, shellN, now)), res.floorK);
      const f = yield* sys.factorRawP(Kt);
      if (f.zeroPivots.length || f.negativePivots > 0) {
        f.dispose?.();
        throw new ModelError(`Load set "${set.name}" is at or above the elastic buckling load of the structure, so a second-order equilibrium state does not exist. Run a buckling analysis to see the critical load factor.`);
      }
      // Moved supports also act through the geometric stiffness: −(K + Kg) of the supported columns times the movement.
      if (moved) b = sys.rhs(set.loads.F, e => { const G = sys.elementKg(e, N, shellN, now), Ke = stiffness(e); return G ? Ke.map((r, i) => r.map((x, j) => x + G[i][j])) : Ke; });
      const un = sys.expand(f.solve(b));
      f.dispose?.();
      let dn = 0, nn = 0;
      for (let i = 0; i < un.length; i++) { dn += (un[i] - u[i]) ** 2; nn += un[i] ** 2; }
      u = un;
      res = sys.recover(set.name, u, set.loads, { axial: N, shellN, ...(sys.nv ? { solids: now } : {}), ...extra, iterations: it });
      res.axial = N;
      if (Math.sqrt(dn) <= tol * Math.sqrt(nn) + 1e-300) { converged = true; break; }
    }
    if (!converged) res.partial = 'not converged';
    return res;
  }
}

// ---- eigenvalue problems ---------------------------------------------------------------
/**
 * Subspace iteration for the smallest eigenvalues of K x = lambda B x with K
 * positive definite and B symmetric (mass, or minus the geometric stiffness).
 * Each sweep applies K^-1 B to a block of vectors, orthonormalizes it, and
 * solves the projected problem exactly (Bathe, "Finite Element Procedures",
 * section 11.6). Returned eigenvalues are the smallest positive ones.
 */
export function subspaceIteration(K: SymCSC, fK: Factor, B: SymCSC, p: number, cancelled?: () => boolean, opt: { block?: number; maxIter?: number } = {}): { values: number[]; vectors: Float64Array[]; iterations: number; converged: boolean } {
  const n = K.n;
  if (n === 0) return { values: [], vectors: [], iterations: 0, converged: true };
  if (fK instanceof IterativeFactor) return fK.eigen(B, Math.min(n, p), cancelled);
  let q = Math.min(n, opt.block ?? Math.max(2 * p, p + 8)), converged = false;
  // Start block: B * ones, unit vectors on the largest B/K diagonal ratios, then pseudo-random fill.
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  let X: Float64Array[] = [];
  for (let j = 0; j < q; j++) { const x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = j === 0 ? 1 : rnd(); X.push(x); }
  let prev: number[] = [], values: number[] = [], it = 0;
  const dotv = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
  for (it = 1; it <= (opt.maxIter ?? 80); it++) {
    if (cancelled?.()) throw new Error('Analysis cancelled');
    // Inverse iteration step and orthonormalization (modified Gram–Schmidt, twice for stability).
    const Q: Float64Array[] = [];
    for (const y of solveAll(fK, X.map(x => B.mul(x)))) {
      const n0 = Math.sqrt(dotv(y, y));
      for (let pass = 0; pass < 2; pass++) for (const qv of Q) { const c = dotv(qv, y); for (let i = 0; i < n; i++) y[i] -= c * qv[i]; }
      const nrm = Math.sqrt(dotv(y, y));
      if (nrm > 1e-10 * n0 && nrm > 0) { for (let i = 0; i < n; i++) y[i] /= nrm; Q.push(y); }
    }
    q = Q.length;
    if (q === 0) return { values: [], vectors: [], iterations: it, converged: true };
    const KQ = Q.map(x => K.mul(x)), BQ = Q.map(x => B.mul(x));
    const Kr = Q.map(a => KQ.map(kb => dotv(a, kb))), Br = Q.map(a => BQ.map(bb => dotv(a, bb)));
    for (let i = 0; i < q; i++) for (let j = i + 1; j < q; j++) { Kr[i][j] = Kr[j][i] = (Kr[i][j] + Kr[j][i]) / 2; Br[i][j] = Br[j][i] = (Br[i][j] + Br[j][i]) / 2; }
    // Reduced problem via Cholesky of Kr:  (L^-1 Br L^-T) y = mu y,  mu = 1/lambda.
    const L = denseCholesky(Kr);
    const fwd = (M: number[][]) => { // solve L * Z = M (columns)
      const Z = M.map(r => [...r]);
      for (let c = 0; c < q; c++) for (let i = 0; i < q; i++) { let s = Z[i][c]; for (let k = 0; k < i; k++) s -= L[i][k] * Z[k][c]; Z[i][c] = s / L[i][i]; }
      return Z;
    };
    const T1 = fwd(Br), T1t = T1[0].map((_, j) => T1.map(r => r[j])), C = fwd(T1t);
    for (let i = 0; i < q; i++) for (let j = i + 1; j < q; j++) C[i][j] = C[j][i] = (C[i][j] + C[j][i]) / 2;
    const eig = jacobiEigen(C);
    const order = eig.values.map((mu, i) => ({ mu, i })).sort((a, b) => b.mu - a.mu);     // largest mu first
    const Xn: Float64Array[] = [];
    values = [];
    for (const { mu, i } of order) {
      // z = L^-T y
      const z = new Array<number>(q).fill(0);
      for (let r = q - 1; r >= 0; r--) { let s = eig.vectors[r][i]; for (let k = r + 1; k < q; k++) s -= L[k][r] * z[k]; z[r] = s / L[r][r]; }
      const x = new Float64Array(n);
      for (let k = 0; k < q; k++) { const c = z[k], qk = Q[k]; if (c !== 0) for (let r = 0; r < n; r++) x[r] += c * qk[r]; }
      Xn.push(x); values.push(mu > 0 ? 1 / mu : Infinity);
    }
    X = Xn;
    const m = Math.min(p, values.length);
    let done = prev.length >= m;
    for (let i = 0; i < m && done; i++) if (values[i] !== prev[i] && !(Math.abs(values[i] - prev[i]) <= 1e-10 * Math.abs(values[i]))) done = false;
    prev = values.slice();
    if (done) { converged = true; break; }
  }
  const keep = values.map((val, i) => ({ val, i })).filter(o => Number.isFinite(o.val)).slice(0, p);
  return { values: keep.map(o => o.val), vectors: keep.map(o => X[o.i]), iterations: it, converged };
}

/** Scale a mode so that its largest translation is 1 and return it in global axes. */
function modeShape(sys: FESystem, x: Float64Array): Float64Array {
  const u = sys.expand(x);
  for (let i = 0; i < u.length; i++) if (sys.fixed[i] === 1) u[i] = 0;
  sys.toGlobalAxes(u);
  let mx = 0, sign = 1;
  for (let nIdx = 0; nIdx < sys.nn; nIdx++) for (let d = 0; d < 3; d++) { const a = u[6 * nIdx + d]; if (Math.abs(a) > mx) { mx = Math.abs(a); sign = Math.sign(a) || 1; } }
  if (mx === 0) for (let i = 0; i < u.length; i++) mx = Math.max(mx, Math.abs(u[i]));
  if (mx > 0) for (let i = 0; i < u.length; i++) u[i] *= sign / mx;
  return u;
}

/** Linear buckling: (K + lambda Kg(N_ref)) phi = 0 with N_ref from a linear static solution of the reference load set. */
export const solveBuckling = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveBucklingSteps(model, opt, cancelled));
export function* solveBucklingSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  if (opt.twist) return solveTwistBuckling(model, { loadSet: opt.loadSet, modes: opt.modes, asDrawn: opt.asDrawn, ...opt.twist }, cancelled);
  const warn = checkModel(model, opt);
  if (opt.asDrawn) return yield* bucklingOf(model, opt, cancelled);
  const frames = model.beams.some(b => b.type === 'beam'), ratio = new Float64Array(model.beams.length), unit = new Float64Array(model.beams.length), change = new Float64Array(model.beams.length), d = new Float64Array(model.beams.length);
  // First with the elements as they are. Their factors are never too low, so an element that stays far below its own Euler load
  // at the highest of these factors needs no division; the others are divided until the error is small (refine.ts).
  let r: FEResult | null = null, failed: unknown = null, N: CaseResult | null = null;
  try { r = yield* bucklingOf(model, opt, cancelled); N = r.cases[0]; } catch (e) { if (!frames || cancelled?.() || !(e instanceof ModelError)) throw e; failed = e; }
  if (!frames) return r!;
  if (!N) {
    // No free node, or no mode with these elements: the axial forces come from the linear analysis.
    const st = yield* solveStaticSteps(model, cancelled), name = opt.loadSet || (model.combos[0]?.name ?? model.cases[0]); N = st.cases.find(c => c.name === name) ?? null; if (!N) throw failed;
  }
  const force = N; model.beams.forEach((b, e) => { if (b.type === 'beam') { const c = Math.abs(axialForce(force, e)); unit[e] = c > 1e-12 * model.materials[b.mat].E * model.sections[b.sec].A ? c * unitRatio(model, e) : 0; if (unit[e] > 0) change[e] = axialChange(force, e) * unitRatio(model, e); } });
  let n: Uint8Array | undefined, left: number[] = [];
  for (let pass = 0; pass < 5; pass++) {
    const v = r?.modes.map(q => q.value) ?? [], top = v.length ? v[v.length - 1] : 0;
    // Without factors every member in compression is divided into four.
    for (let e = 0; e < ratio.length; e++) ratio[e] = r ? Math.max(unit[e] * v[0], unit[e] * top * FIRST / HIGHER) : unit[e] > 0 ? 1e-9 : 0;
    for (let e = 0; e < d.length; e++) d[e] = r ? change[e] * v[0] : 0;
    const p = plan(model, ratio, d, r ? byRatio(FIRST) : () => 4, n); left = p.left;
    if (!p.some) { if (!r) throw failed; break; }
    n = p.n; const pieces = divide(model, n);
    r = yield* bucklingOf(pieces.model, opt, cancelled);
    r.model = model; r.cases = r.cases.map(c => joinCase(model, pieces, c)); r.modes = r.modes.map(q => joinMode(model, pieces, q));
    r.messages = [...new Set([...model.warnings, ...warn, ...r.messages])];
  }
  const out = r!; if (n) { out.notes.unshift(divisionNote(model, n)); out.stats.divided = Array.from(n).reduce((a, k) => a + k - 1, 0); } if (left.length) out.messages.push(tooCoarse(model, left));
  // Bars with one element and no bending: their own buckling is not part of the eigenvalue problem.
  const first = out.modes[0].value, bars = model.beams.map((b, e) => ({ b, e })).filter(({ b }) => b.type === 'truss' || b.type === 'compression').filter(({ b }) => Math.min(model.sections[b.sec].Iy, model.sections[b.sec].Iz) > 0).map(({ b, e }) => ({ id: b.id, f: 1 / (compression(force, e) * unitRatio(model, e)) })).filter(q => q.f < first).sort((a, b) => a.f - b.f);
  if (bars.length) out.messages.push(`${bars.length} truss member(s) reach their own Euler load before the structure buckles, the first "${bars[0].id}" at a load factor of ${bars[0].f.toPrecision(4)}. Truss members have no bending, so this analysis does not find their buckling.`);
  return out;
}
function* bucklingOf(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), warn = checkModel(model, opt);
  const sys = new FESystem(model, cancelled);
  sys.messages.push(...warn);
  const loads = sys.buildLoads(true), K = sys.assembleK(), f = yield* sys.factorP(K);
  const set = loadSets(sys, loads, opt.loadSet)[0];
  if (sys.unilateral.length) sys.messages.push('Tension-only, compression-only and cable members act as ordinary two-way bars in the buckling analysis.');
  refuseTendons(model, [set.name]);
  const uRef = sys.expand(f.solve(sys.rhs(set.loads.F))), ref = sys.recover(set.name, uRef, set.loads), sN = ref.solidN;
  const Kg = sys.addFloorK(sys.assembleKg(axialOf(ref, sys.nb), ref.shellS, { uS: uRef, loads: set.loads }), ref.floorK);
  // Forces that strain the material by less than 1e-15 are rounding error, not a load that could make anything buckle.
  const any = axialOf(ref, sys.nb).some((N, e) => Math.abs(N) > 1e-15 * model.materials[model.beams[e].mat].E * model.sections[model.beams[e].sec].A)
    || ref.shellS.some((N, i) => i % 8 < 3 && Math.abs(N) > 1e-15 * model.materials[model.shells[Math.floor(i / 8)].mat].E * model.shells[Math.floor(i / 8)].t)
    || !!ref.floorK?.some(k => k !== 0) || !!sN?.some(x => Math.abs(x) > 1e-15 * Math.max(...model.materials.map(m => m.E)));
  if (!any) throw new ModelError(`Load set "${set.name}" produces no axial or membrane forces, so there is nothing to buckle.`);
  const B = K.like(); for (let i = 0; i < B.val.length; i++) B.val[i] = -Kg.val[i];
  const ts = now();
  // Members in tension give negative eigenvalues, which slow the iteration down and can hide a mode. The result is therefore
  // checked: K + s Kg has as many negative pivots as there are buckling factors below s (Sylvester's law of inertia).
  const want = Math.min(opt.modes ?? 6, K.n);
  const below = (s: number): number => { const g = sys.factorRaw(K.axpy(s, Kg)), n = g.negativePivots; g.dispose?.(); return n; };
  const complete = (e: { values: number[]; converged: boolean }): boolean => {
    const v = e.values, s = v.length ? v[v.length - 1] * (1 - 1e-6) : 0;
    return e.converged && v.length === want && below(s) === v.filter(x => x < s).length;
  };
  let eig = subspaceIteration(K, f, B, want, cancelled), sure = complete(eig);
  if (!sure) {
    // Second way: with a shift s below the first factor, (K + s Kg) x = m K x has only positive eigenvalues m = 1 − s / lambda.
    // The buckling factors come first (m < 1), the negative ones last (m > 1). A shift is safe when K + s Kg has no negative pivot.
    let ratio = Infinity;
    for (let j = 0; j < K.n; j++) for (let k = K.colPtr[j]; k < K.colPtr[j + 1]; k++) if (K.rowIdx[k] === j && Kg.val[k] !== 0) ratio = Math.min(ratio, K.val[k] / Math.abs(Kg.val[k]));
    const top = 1e6 * ratio, total = below(top);                      // factors above `top` have no meaning
    if (total === 0) { eig = { ...eig, values: [], vectors: [] }; sure = true; }
    else {
      let s = eig.values.length ? 0.9 * eig.values[0] : top;
      while (below(s) > 0) s /= 2;
      const Ks = K.axpy(s, Kg), fs = sys.factorRaw(Ks), p = Math.min(want, total);
      for (let block = Math.max(2 * p, p + 8), k = 0; k < 3 && !sure; k++, block *= 2) {
        const e = subspaceIteration(Ks, fs, K, p, cancelled, { block: Math.min(K.n, block), maxIter: 300 });
        const keep = e.values.map((m, i) => ({ v: m < 1 ? s / (1 - m) : Infinity, x: e.vectors[i] })).filter(q => q.v < top);
        eig = { values: keep.map(q => q.v), vectors: keep.map(q => q.x), iterations: e.iterations, converged: e.converged };
        const last = keep.length ? keep[keep.length - 1].v * (1 - 1e-6) : 0;
        sure = e.converged && keep.length === p && below(last) === eig.values.filter(x => x < last).length;
      }
      fs.dispose?.();
    }
  }
  if (!sure) sys.messages.push('The higher buckling modes did not settle completely; the first one is reliable, but some of the others may be inaccurate or missing.');
  sys.stats.tSolve = now() - ts;
  if (!eig.values.length) throw new ModelError(`Load set "${set.name}" only puts the structure in tension: no positive buckling load factor exists.`);
  const modes: ModeResult[] = eig.values.map((val, i) => ({ value: val, shape: modeShape(sys, eig.vectors[i]), label: `Mode ${i + 1}: load factor ${val.toPrecision(6)}` }));
  if (modes[0].value < 1) sys.messages.push(`The first buckling load factor is ${modes[0].value.toPrecision(4)} (< 1): load set "${set.name}" exceeds the elastic critical load.`);
  const more = afterBuckling(sys, f, uRef, axialOf(ref, sys.nb), ref, modesOf(sys, K, eig.values, eig.vectors)); sys.messages.push(...more.messages); sys.notes.push(...more.notes);
  noteTorsion(sys);
  if (model.beams.some(b => b.type === 'beam')) sys.notes.push(TWIST_IS_OFF);
  return sys.finish('buckling', [ref], modes, t0, `, reference load set "${set.name}"`);
}

/** Natural frequencies and mode shapes: K phi = omega^2 M phi. */
export const solveModal = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveModalSteps(model, opt, cancelled));
export function* solveModalSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), warn = checkModel(model, opt);
  const sys = new FESystem(model, cancelled);
  sys.messages.push(...warn);
  const K = sys.assembleK(), f = yield* sys.factorP(K), M = sys.assembleM(opt.consistentMass !== false);
  let any = false; for (let i = 0; i < M.val.length; i++) if (M.val[i] !== 0) { any = true; break; }
  if (!any) throw new ModelError('The model has no mass. Give the materials a density greater than zero.');
  const ts = now();
  const eig = subspaceIteration(K, f, M, opt.modes ?? 6, cancelled);
  sys.stats.tSolve = now() - ts;
  const modes: ModeResult[] = eig.values.map((val, i) => {
    const hz = Math.sqrt(val) / (2 * Math.PI);
    return { value: hz, shape: modeShape(sys, eig.vectors[i]), label: `Mode ${i + 1}: ${hz.toPrecision(5)} Hz (T = ${(1 / hz).toPrecision(4)} s)` };
  });
  return sys.finish('modal', [], modes, t0, opt.consistentMass !== false ? ', consistent mass' : ', lumped mass');
}

// ---- geometrically nonlinear analysis ------------------------------------------------------
/**
 * Large-displacement analysis by Newton–Raphson with load steps, or by the
 * cylindrical arc-length method (Crisfield 1981) when `arcLength` is set.
 *
 * Kinematics: frame members are co-rotational 3D beams (corot.ts): their rigid-body
 * motion, including finite rotations, is followed exactly and the deformation
 * relative to the moving frame is small and linear. Nodal rotations are kept as
 * rotation matrices and updated by the rotation increments of each iteration.
 * Truss, cable and tension/compression-only members use an exact co-rotational
 * bar (engineering strain on the current chord). Shell elements, two-node springs
 * and frame members with released translations stay geometrically linear.
 *
 * Rigid diaphragms turn about the vertical axis by any angle: the constraint is rewritten for the present position of
 * the floor before every evaluation (turnFloor), and the tangent gets the term of the circular paths (floorStiffness).
 * The floor stays level: its nodes still move up and down and tilt freely, as in the other analyses.
 *
 * Robustness: slack cables give a singular tangent. The Newton step is then
 * regularized (K + mu*I, Levenberg–Marquardt style) and accepted only if it
 * lowers the total potential energy, which makes the iteration behave like a
 * safeguarded energy minimization for cable nets.
 */
/** Cases that did not reach the full load (or did not settle) become errors of the result, and their names say so wherever they appear. */
export function markPartial(r: FEResult, advice = 'The structure may have no equilibrium near this state at a higher load (buckling or a mechanism), or the load steps are too large. Try more load steps, or Arc Length to follow the path past a limit point.'): void {
  for (const c of r.cases) if (c.partial && !c.of) { c.of = c.name; c.name = `${c.of} (partial: ${c.partial})`; (r.errors ??= []).push(`Load set "${c.of}": ${c.partial === 'not settled' ? 'the set of tension-only and compression-only members that are active did not settle. The results are from the last iteration and are not in equilibrium. Check the bracing and the loads.' : c.partial === 'unstable' ? 'the state at the full load is an unstable equilibrium. A perfectly straight member above its buckling load stays straight in the calculation, but not in reality, and a beam without lateral support can buckle sideways. Hold it sideways where something does so in reality; otherwise add a small lateral load or an initial deflection, or run a Buckling Analysis.' : c.partial === 'elements too long' ? `the elements are too long for its large deflections, and with shorter ones the analysis ${c.reached === undefined ? 'did not converge' : `stopped at a load factor of ${c.reached.toPrecision(3)}`}. The results are from the long elements and can be wrong. Try more load steps, and a smaller Size at Beam.` : `${c.reached === undefined ? 'the analysis did not converge' : `the analysis stopped at a load factor of ${c.reached.toPrecision(3)}, before the full load`}. The results shown are partial. ${advice}`}`); }
}
interface NLState { u: Float64Array; R: Float64Array }
const NONLINEAR_SET = definePart('nonlinear-set', ({ model, opt }: { model: FEModel; opt: AnalysisOptions }) => { const s = nonlinearSetUp(model, opt); return (i: number) => s.solveSet(i); });
export const solveNonlinear = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveNonlinearSteps(model, opt, cancelled));
export function* solveNonlinearSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  return yield* onDivided(model, opt, cancelled, nonlinearOf, byRatio(COROT), true);
}
function* nonlinearOf(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), { sys, count, start, solveSet } = nonlinearSetUp(model, opt, cancelled);
  const rs = yield* runParts(NONLINEAR_SET, { model, opt }, Array.from({ length: count }, (_, i) => i), solveSet, { bytes: helperBytes(sys, sys.pattern) });
  const out = sys.finish('nonlinear', gatherSets(sys, rs), [], t0); markPartial(out);
  out.path = [start, ...rs.flatMap(r => r.path ?? [])];
  return out;
}
function nonlinearSetUp(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): { sys: FESystem; count: number; start: number[]; solveSet: (i: number) => SetResult } {
  const warn = checkModel(model, opt);
  const sys = new FESystem(model, cancelled, true);
  sys.messages.push(...warn);
  const bars: number[] = [], corot: number[] = [], linearFrames: number[] = [];
  model.beams.forEach((b, e) => {
    if (b.type !== 'beam') bars.push(e);
    else if (b.rel.some((r, i) => r && i % 6 < 3)) linearFrames.push(e);       // released translations: kept linear
    else corot.push(e);
  });
  if (sys.ns) sys.notes.push('Shell elements are geometrically linear in this analysis; frame, truss and cable members follow large displacements.');
  if (sys.nv) sys.notes.push('Solid elements are geometrically linear in this analysis.');
  if (sys.nk) sys.notes.push('Two-node springs are linear in this analysis: their stiffness acts in fixed axes and does not turn with the structure.');
  if (linearFrames.length) sys.notes.push(`${linearFrames.length} frame member(s) with released translations (for example an axial release) are kept geometrically linear in this analysis.`);
  if (bars.length === 0 && corot.length === 0) sys.messages.push('The model has no frame, truss or cable members, so the nonlinear analysis reduces to a linear one.');
  const loads = sys.buildLoads(false);
  const nSteps = Math.max(1, Math.round(opt.steps ?? 10)), tol = opt.tol ?? 1e-8, maxIter = opt.maxIter ?? 200;
  const ndof = 6 * sys.nn, neq = sys.neq, nn = sys.nn;
  const nonlinearSet = new Set([...bars, ...corot]);
  // Linear part of the stiffness (shells, springs, frames with released translations).
  const linearPart = (): SymCSC => { const K = sys.assemble(e => (nonlinearSet.has(e) ? null : sys.Ke[e])); for (let i = 0; i < ndof; i++) if (sys.spring[i] > 0) sys.addTo(K, [i], [[sys.spring[i]]]); return K; };
  let Klin = linearPart();
  // Rigid floors that can turn, and those that cannot because of supports in their plane.
  const turning = sys.diaphragms.filter(g => !g.held.length);
  for (const g of sys.diaphragms) if (g.held.length && sys.terms.get(6 * g.def.master + 5)?.length !== 0) throw new ModelError(`The rigid diaphragm "${g.def.name}" is held by supports in its plane but can still turn about them. The nonlinear analysis does not follow that motion. Also restrain rz of one of its nodes, remove the supports in its plane, or use the second-order analysis.`);
  const barData = bars.map(e => {
    const b = model.beams[e], mat = model.materials[b.mat], sec = model.sections[b.sec];
    const L0 = dist(nodeXYZ(model, b.n[0]), nodeXYZ(model, b.n[1])), EA = mat.E * sec.A;
    // Natural (unstressed) length: the drawn length times the slack factor, shortened by any pretension.
    return { e, n: b.n, EA, Ln: L0 * (b.l0 > 0 ? b.l0 : 1) / (1 + b.pre / EA), type: b.type };
  });
  const corotData = corot.map(e => {
    const b = model.beams[e], kin = sys.kin[e], R = kin.R;
    const el: CorotElement = { n: b.n, R0: [0, 1, 2].flatMap(i => [0, 1, 2].map(j => R[3 * j + i])), off: b.off ? [[...b.off[0]], [...b.off[1]]] : [[0, 0, 0], [0, 0, 0]], l0: kin.L, K7: localK7(kin.k, kin.released) };
    return { e, el, dofs: sys.elementDofs(e) };
  });
  const X0 = model.nodes;
  let size = 0;
  { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let n = 0; n < nn; n++) for (let d = 0; d < 3; d++) { lo[d] = Math.min(lo[d], X0[3 * n + d]); hi[d] = Math.max(hi[d], X0[3 * n + d]); } size = Math.max(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]), 1e-9); }
  const identity = () => { const R = new Float64Array(9 * nn); for (let n = 0; n < nn; n++) { R[9 * n] = 1; R[9 * n + 4] = 1; R[9 * n + 8] = 1; } return R; };
  const copyState = (s: NLState): NLState => ({ u: Float64Array.from(s.u), R: Float64Array.from(s.R) });
  /** Add s times a free-DOF increment: translations add, rotations compose (R ← exp(Δθ) R). */
  const apply = (st: NLState, x: Float64Array, s: number) => {
    for (let n = 0; n < nn; n++) {
      const w = [0, 0, 0];
      for (let d = 0; d < 6; d++) { const i = 6 * n + d, q = sys.eq[i], t = q < 0 ? sys.terms.get(i) : undefined; if (q < 0 && !t) continue; const dx = s * (t ? t.reduce((a, y) => a + (sys.eq[y.d] >= 0 ? y.c * x[sys.eq[y.d]] : 0), 0) : x[q]); st.u[i] += dx; if (d >= 3) w[d - 3] = dx; }
      if (w[0] !== 0 || w[1] !== 0 || w[2] !== 0) st.R.set(mm(expSO3(w), Array.from(st.R.subarray(9 * n, 9 * n + 9))), 9 * n);
    }
    // Nodes of a rigid floor: exact positions for its rotation.
    for (const g of turning) { const m = 6 * g.def.master, D = turnFloor(g, st.u[m + 5], sys.terms); g.nodes.forEach((n, i) => { if (i) { st.u[6 * n] = st.u[m] + D.dx[i] - g.dx[i]; st.u[6 * n + 1] = st.u[m + 1] + D.dy[i] - g.dy[i]; } }); }
  };
  const posOf = (st: NLState, n: number) => [X0[3 * n] + st.u[6 * n], X0[3 * n + 1] + st.u[6 * n + 1], X0[3 * n + 2] + st.u[6 * n + 2]];
  const rotOf = (st: NLState, n: number) => Array.from(st.R.subarray(9 * n, 9 * n + 9));

  /** Internal force (solver axes are taken as global here), tangent, strain energy and member forces at a configuration. */
  let Fnow: Float64Array | null = null;         // external forces of the load set that is being solved
  const evaluate = (st: NLState, wantK: boolean, lam = 1) => {
    // The constraints are written for this configuration, also for every gather() that follows.
    const floors = turning.map(g => turnFloor(g, st.u[6 * g.def.master + 5], sys.terms));
    if (turning.length && wantK) Klin = linearPart();
    const u = st.u, fint = new Float64Array(ndof), Kt = wantK ? Klin.axpy(0, Klin) : null, Nbar = new Float64Array(barData.length);
    let energy = 0;
    // Linear elements: f = Ke u, energy = 0.5 u^T Ke u.
    for (let e = 0; e < sys.elNodes.length; e++) {
      if (nonlinearSet.has(e)) continue;
      const dofs = sys.elementDofs(e), Ke = sys.Ke[e];
      for (let i = 0; i < dofs.length; i++) { let s = 0; for (let j = 0; j < dofs.length; j++) s += Ke[i][j] * u[dofs[j]]; fint[dofs[i]] += s; energy += 0.5 * s * u[dofs[i]]; }
    }
    for (let i = 0; i < ndof; i++) if (sys.spring[i] > 0) { fint[i] += sys.spring[i] * u[i]; energy += 0.5 * sys.spring[i] * u[i] * u[i]; }
    barData.forEach((bd, k) => {
      const [a, b] = bd.n;
      const d = [0, 1, 2].map(i => X0[3 * b + i] + u[6 * b + i] - X0[3 * a + i] - u[6 * a + i]);
      const l = Math.hypot(d[0], d[1], d[2]), ex = d.map(x => x / l);
      let N = bd.EA * (l - bd.Ln) / bd.Ln, active = true;
      if ((bd.type === 'cable' || bd.type === 'tension') && N < 0) { N = 0; active = false; }
      if (bd.type === 'compression' && N > 0) { N = 0; active = false; }
      Nbar[k] = N;
      if (active) energy += 0.5 * bd.EA * (l - bd.Ln) ** 2 / bd.Ln;
      for (let i = 0; i < 3; i++) { fint[6 * a + i] -= N * ex[i]; fint[6 * b + i] += N * ex[i]; }
      if (Kt) {
        const km = active ? bd.EA / bd.Ln : 0, kgeo = N / l;
        const Kb: Mat = Array.from({ length: 6 }, () => new Array<number>(6).fill(0));
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const val = km * ex[i] * ex[j] + kgeo * ((i === j ? 1 : 0) - ex[i] * ex[j]); Kb[i][j] = val; Kb[3 + i][3 + j] = val; Kb[i][3 + j] = -val; Kb[3 + i][j] = -val; }
        sys.addTo(Kt, [6 * a, 6 * a + 1, 6 * a + 2, 6 * b, 6 * b + 1, 6 * b + 2], Kb);
      }
    });
    const cr = corotData.map(cd => {
      const [a, b] = cd.el.n, x1 = posOf(st, a), x2 = posOf(st, b), R1 = rotOf(st, a), R2 = rotOf(st, b);
      const res = corotForces(cd.el, x1, x2, R1, R2);
      energy += res.energy;
      for (let i = 0; i < 12; i++) fint[cd.dofs[i]] += res.f[i];
      if (Kt) {
        sys.addTo(Kt, cd.dofs, corotTangent(cd.el, x1, x2, R1, R2));
      }
      return res;
    });
    // Second derivative of the circular paths of floor nodes; `lam` scales the external forces.
    if (Kt) turning.forEach((g, i) => { const k = floorStiffness(g, Fnow ? fint.map((f, q) => f - lam * Fnow![q]) : fint, floors[i].dx, floors[i].dy); if (k !== 0) sys.addTo(Kt, [6 * g.def.master + 5], [[k]]); });
    return { fint, Kt, energy, Nbar, cr };
  };
  if (sys.nodeAxes.size && (bars.length || corot.length)) sys.messages.push('Rotated supports are treated as global-axis supports for frame, truss and cable members in nonlinear analysis.');

  /** Forces on all degrees of freedom to the equations (through the rigid floors in their present position), and displacements read at the equations. */
  const freeOf = (full: Float64Array) => sys.gather(full), dispOf = (full: Float64Array) => { const b = new Float64Array(neq); for (let i = 0; i < ndof; i++) if (sys.eq[i] >= 0) b[sys.eq[i]] = full[i]; return b; };
  const norm = (a: Float64Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s); };
  const mon = opt.monitor && opt.monitor.node >= 0 && opt.monitor.node < nn ? 6 * opt.monitor.node + opt.monitor.dof : -1;
  let path: number[][] = [];
  const record = (lam: number, uu: Float64Array) => path.push(mon >= 0 ? [lam, norm(dispOf(uu)), uu[mon]] : [lam, norm(dispOf(uu))]);

  const solveOne = (set: { name: string; loads: CaseLoads }): CaseResult => {
    const Fext = set.loads.F; Fnow = Fext;
    for (const g of turning) turnFloor(g, 0, sys.terms);
    // With rigid floors the reduced load vector depends on their rotation: it is formed again after every evaluation.
    let Ff = freeOf(Fext); const fn = Math.max(norm(Ff), 1e-12);
    let state: NLState = { u: new Float64Array(ndof), R: identity() };
    let totalIt = 0, lambda = 0, reached = 1;
    const trial = (x: Float64Array, s: number) => { const t = copyState(state); apply(t, x, s); return t; };
    // Rotational load terms use the accumulated rotation increments (exact for rotations about one fixed axis).
    const potential = (uu: Float64Array, lam: number, energy: number) => { let w = 0; for (let i = 0; i < ndof; i++) w += Fext[i] * uu[i]; return energy - lam * w; };
    // The forces come from strains, and those from differences of coordinates, so they carry a rounding error of about EA/L times the
    // last digit of the coordinates. A residual below it cannot be reduced: it counts as converged even if the loads are tiny.
    const floor = 8 * 2.2e-16 * size * Math.max(0, ...barData.map(b => b.EA / b.Ln), ...corotData.map(c => Math.abs(c.el.K7[0][0])));
    const scaleK = Math.max(barData[0]?.EA ?? 0, corotData[0] ? Math.abs(corotData[0].el.K7[0][0]) * corotData[0].el.l0 : 0, 1);
    const factorReg = (Kt: SymCSC, mu0: number): { f: Factor; mu: number } => {
      const dg = Kt.diagonal(); let avg = 0; for (let i = 0; i < neq; i++) avg += Math.abs(dg[i]);
      avg = Math.max(avg / Math.max(neq, 1), 1e-6 * scaleK);
      let mu = mu0;
      for (let k = 0; k < 60; k++) {
        const A = mu > 0 ? Kt.axpy(0, Kt) : Kt;
        if (mu > 0) for (let i = 0; i < neq; i++) A.add(i, i, mu * avg);
        const f = sys.factorRaw(A);
        if (!f.zeroPivots.length && f.negativePivots === 0) return { f, mu };
        if (opt.arcLength && !f.zeroPivots.length) return { f, mu };       // negative pivots are expected past a limit point
        f.dispose?.();
        mu = mu === 0 ? 1e-8 : mu * 10;
      }
      throw new ModelError('The tangent stiffness stays singular: the structure is a mechanism even when loaded. Check supports and connectivity.');
    };

    if (!opt.arcLength) {
      let mu = 0, done = 0, h = 1 / nSteps, step = 1;
      // A step that does not converge is taken back and repeated with half its size; after a success the size grows again.
      while (step <= nSteps) {
        if (cancelled?.()) throw new Error('Analysis cancelled');
        const goal = step / nSteps; lambda = done + h < goal - 1e-12 ? done + h : goal;
        const before = copyState(state); let converged = false;
        for (let it = 0; it < (h < 1 / nSteps - 1e-12 ? Math.min(maxIter, 60) : maxIter); it++) {
          totalIt++;
          const st = evaluate(state, true, lambda);
          const r = new Float64Array(neq); const fi = freeOf(st.fint); if (turning.length) Ff = freeOf(Fext);
          for (let i = 0; i < neq; i++) r[i] = lambda * Ff[i] - fi[i];
          if (norm(r) <= Math.max(tol * fn, floor) && it > 0) { converged = true; break; }
          if (norm(r) <= 1e-13 * fn) { converged = true; break; }
          const fr = factorReg(st.Kt!, mu); mu = fr.mu;
          const du = fr.f.solve(r); fr.f.dispose?.();
          // Backtracking on the total potential energy. Close to equilibrium the energy changes by less than its own rounding
          // error (which comes from the strains, computed from differences of coordinates, times the axial forces). There it
          // cannot judge a step, and the unbalanced force decides.
          const P0 = potential(state.u, lambda, st.energy); let gain = 0, level = 0; for (let i = 0; i < neq; i++) gain += r[i] * du[i];
          for (const N of st.Nbar) level += Math.abs(N); for (const q of st.cr) level += Math.abs(q.s[0]);
          const rounding = 64 * 2.2e-16 * (Math.abs(st.energy) + Math.abs(P0 - st.energy) + size * level), r0 = norm(r);
          const closer = (et: { fint: Float64Array }): boolean => { const f = freeOf(et.fint), F = turning.length ? freeOf(Fext) : Ff; let s = 0; for (let i = 0; i < neq; i++) s += (lambda * F[i] - f[i]) ** 2; return Math.sqrt(s) <= r0; };
          // A floor turns by at most half a radian per iteration: with almost no stiffness at the start it could otherwise go around several times.
          const spin = turning.reduce((a, g) => Math.max(a, Math.abs(du[sys.eq[6 * g.def.master + 5]] ?? 0)), 0), first = spin > 0.5 ? 0.5 / spin : 1;
          let alpha = first, ok = false;
          for (let ls = 0; ls < 30; ls++) {
            const ut = trial(du, alpha), et = evaluate(ut, false);
            if (potential(ut.u, lambda, et.energy) <= P0 + 1e-14 * Math.abs(P0) || (Math.abs(alpha * gain) <= rounding && closer(et))) { ok = true; break; }
            alpha /= 2;
          }
          if (!ok) { mu = mu === 0 ? 1e-8 : mu * 10; continue; }
          apply(state, du, alpha);
          if (alpha === first) mu = mu < 1e-12 ? 0 : mu / 10; else if (alpha < 0.25) mu = mu === 0 ? 1e-8 : mu * 2;
        }
        if (!converged) { state = before; lambda = done; mu = 0; h /= 2; if (h < 1 / (64 * nSteps)) break; continue; }
        done = lambda; h = Math.min(2 * h, 1 / nSteps);
        if (lambda === goal) { record(lambda, state.u); step++; }
      }
      if (step <= nSteps) { lambda = done; if (done > (step - 1) / nSteps + 1e-12) record(done, state.u); reached = done; }
    } else {
      // Cylindrical arc-length: constraint |du_step| = dl, root choice by the angle with the previous step.
      let dl = 0, dl0 = 0; let prevStep: Float64Array | null = null;
      const maxSteps = nSteps * 40;
      for (let step = 1; step <= maxSteps && lambda < 1 - 1e-12; step++) {
        if (cancelled?.()) throw new Error('Analysis cancelled');
        const st = evaluate(state, true, lambda); if (turning.length) Ff = freeOf(Fext);
        const fr = factorReg(st.Kt!, 0);
        const ut = fr.f.solve(Ff); fr.f.dispose?.();
        if (step === 1) { dl = norm(ut) / nSteps; dl0 = dl; }
        let dlam = dl / norm(ut);
        // Follow the path direction: keep the sign that continues the previous step (or the stiffness sign at the start).
        const sgn = prevStep ? Math.sign(dotN(prevStep, ut)) || 1 : (fr.f.negativePivots % 2 === 0 ? 1 : -1);
        dlam *= sgn;
        const dU = ut.map(x => x * dlam) as Float64Array;
        let lam = lambda + dlam, ok = false, its = 0;
        const start = copyState(state);
        for (let it = 0; it < maxIter; it++) {
          its = it;
          totalIt++;
          state = copyState(start); apply(state, dU, 1);
          const s2 = evaluate(state, true, lam), fi = freeOf(s2.fint); if (turning.length) Ff = freeOf(Fext);
          const r = new Float64Array(neq); for (let i = 0; i < neq; i++) r[i] = lam * Ff[i] - fi[i];
          if (norm(r) <= Math.max(tol * fn, floor)) { ok = true; break; }
          const f2 = factorReg(s2.Kt!, 0).f, dr = f2.solve(r), dt = f2.solve(Ff);
          f2.dispose?.();
          // Quadratic for the load increment: |dU + dr + x*dt|^2 = dl^2.
          const a = dotN(dt, dt), b = 2 * (dotN(dU, dt) + dotN(dr, dt)), c = dotN(dU, dU) + 2 * dotN(dU, dr) + dotN(dr, dr) - dl * dl;
          const disc = b * b - 4 * a * c;
          let x: number;
          if (disc < 0) x = -b / (2 * a);
          else {
            const x1 = (-b + Math.sqrt(disc)) / (2 * a), x2 = (-b - Math.sqrt(disc)) / (2 * a);
            const ang = (xx: number) => { let s = 0; for (let i = 0; i < neq; i++) s += dU[i] * (dU[i] + dr[i] + xx * dt[i]); return s; };
            x = ang(x1) >= ang(x2) ? x1 : x2;
          }
          for (let i = 0; i < neq; i++) dU[i] += dr[i] + x * dt[i];
          lam += x;
        }
        if (!ok) { state = start; dl /= 2; if (dl < 1e-12 * Math.max(dl0, 1e-300)) break; continue; }
        prevStep = Float64Array.from(dU); lambda = lam;
        record(lambda, state.u);
        // Lengthen the arc when the corrector converges quickly, shorten it when it struggles.
        if (its <= 3) dl = Math.min(dl * 1.5, dl0 * 8); else if (its > 7) dl *= 0.6;
      }
      if (lambda >= 1 - 1e-12) {
        // The last arc step overshoots the target: finish with plain Newton iterations at exactly the full load.
        for (let it = 0; it < 40; it++) {
          totalIt++;
          const st = evaluate(state, true, 1), fi = freeOf(st.fint), r = new Float64Array(neq); if (turning.length) Ff = freeOf(Fext);
          for (let i = 0; i < neq; i++) r[i] = Ff[i] - fi[i];
          if (norm(r) <= tol * fn) break;
          const fe = factorReg(st.Kt!, 0).f; apply(state, fe.solve(r), 1); fe.dispose?.();
        }
        lambda = 1;
        record(1, state.u);
      }
      if (lambda < 1 - 1e-6) reached = lambda;
    }
    // Newton's method also finds unstable equilibrium, such as a straight column above its buckling load: the tangent then has a negative pivot.
    let unstable = false;
    if (reached >= 1) { const kt = evaluate(state, true, 1).Kt!, f = sys.factorRaw(kt); unstable = f.negativePivots > 0; f.dispose?.(); }
    // Recover results: linear elements through the standard route, bars and co-rotational frames from their own state.
    const u = state.u;
    const lf = opt.arcLength ? lambda : reached;
    const scaled: CaseLoads = { F: Fext.map(x => x * lf) as Float64Array, feq: set.loads.feq.map(x => x * lf) as Float64Array, w: set.loads.w, sT: set.loads.sT?.map(x => x * lf) };
    const res = sys.recover(set.name, u, scaled);
    const fin = evaluate(state, false);
    barData.forEach((bd, k) => { const o = 12 * bd.e; res.beamQ.fill(0, o, o + 12); res.beamQ[o] = -fin.Nbar[k]; res.beamQ[o + 6] = fin.Nbar[k]; });
    corotData.forEach((cd, k) => {
      const kin = sys.kin[cd.e], p = fin.cr[k].p, feq = Array.from(scaled.feq.subarray(12 * cd.e, 12 * cd.e + 12));
      let d = [0, 0, 0, p[1], p[2], p[3], p[0], 0, 0, p[4], p[5], p[6]];
      if (kin.Tc) { d = matVec(kin.Tc, d); kin.released.forEach((ci, a) => { let s = 0; kin.released.forEach((cj, bb) => { s += kin.kccInv![a][bb] * feq[cj]; }); d[ci] += s; }); }
      res.beamQ.set(endForces(kin, d, feq), 12 * cd.e);
    });
    // Bars are exact for any stretching, frame members only for small strains.
    const strain = corotData.reduce((q, cd, k) => Math.max(q, Math.abs(fin.cr[k].p[0]) / cd.el.l0), 0);
    if (strain > 0.05) sys.messages.push(`Load set "${set.name}": frame members stretch or shorten by up to ${(100 * strain).toPrecision(3)} % of their length. This analysis assumes small strains, so the result is not reliable. Check the size of the loads and the section.`);
    const react = [0, 0, 0], applied = [0, 0, 0];
    res.reactions.fill(0);
    for (let i = 0; i < ndof; i++) {
      if (sys.fixed[i] === 1) res.reactions[i] = fin.fint[i] - scaled.F[i];
      else if (sys.spring[i] > 0) res.reactions[i] = -sys.spring[i] * u[i];
    }
    // Supports in the plane of a rigid floor.
    if (sys.diaphragms.length) { const rest = Float64Array.from(fin.fint, (f, i) => f - scaled.F[i]); for (const g of sys.diaphragms) for (const h of heldReactions(g, rest)) res.reactions[h.dof] = h.value; delete res.floorK; }
    for (let i = 0; i < ndof; i++) if (i % 6 < 3) { applied[i % 6] += scaled.F[i]; react[i % 6] += res.reactions[i]; }
    const err = Math.hypot(applied[0] + react[0], applied[1] + react[1], applied[2] + react[2]);
    // Relative to the force level in the structure, with moments divided by the size of the model: the applied force
    // can be zero (a pure moment load), and in pure bending so are the nodal forces.
    let fLevel = Math.max(Math.hypot(...applied), Math.hypot(...react));
    for (let i = 0; i < ndof; i++) fLevel = Math.max(fLevel, (Math.abs(fin.fint[i]) + Math.abs(scaled.F[i])) / (i % 6 < 3 ? 1 : size));
    res.equilibrium = { applied, reactions: react, error: err, relError: err / Math.max(fLevel, 1e-300), maxResidual: 0 };
    res.iterations = totalIt;
    if (reached < 1) { res.reached = reached; res.partial = `${(100 * reached).toPrecision(3)} % of the load`; }
    else if (unstable) { if (opt.arcLength) sys.messages.push(`Load set "${set.name}": the state at the full load is an unstable equilibrium on the path. The real structure would jump to another state.`); else res.partial = 'unstable'; }
    return res;
  };
  const sets = loadSets(sys, loads, opt.loadSet);
  refuseTendons(model, sets.map(s => s.name));
  return { sys, count: sets.length, start: mon >= 0 ? [0, 0, 0] : [0, 0], solveSet: i => { path = []; const r = oneSet(sys, () => solveOne(sets[i])); return { ...r, path }; } };
}
function dotN(a: Float64Array, b: Float64Array): number { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

export const runAnalysis = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(analysisSteps(model, opt, cancelled));
/** The analysis as steps, some of which may be done on several cores (parallel.ts). */
export function* analysisSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const r = yield* analysisOf(model, opt, cancelled), bad = badResult(r, ['model', 'modes', 'stats', ...(opt.kind === 'staged' ? [] : ['cases'])]);      // cases and modes are checked in finish()
  if (bad) throw new ModelError(bad);
  return r;
}
function* analysisOf(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  if (model.couplings?.length && !['static', 'second-order', 'buckling', 'modal', 'spectrum', 'history'].includes(opt.kind)) throw new ModelError('This analysis does not take the connections between solids and members or shells (Connect To Solid). Use Linear Static, Second-Order, Buckling, Modal, Response Spectrum, Time History or Elastic-Plastic Solids.');
  switch (opt.kind) {
    case 'static': return yield* solveStaticSteps(model, cancelled);
    case 'second-order': return yield* solveSecondOrderSteps(model, opt, cancelled);
    case 'buckling': return yield* solveBucklingSteps(model, opt, cancelled);
    case 'modal': return yield* solveModalSteps(model, opt, cancelled);
    case 'nonlinear': return yield* solveNonlinearSteps(model, opt, cancelled);
    case 'pushover': return solvePushover(model, opt, cancelled);
    case 'spectrum': return yield* solveSpectrumSteps(model, opt, cancelled);
    case 'history': return yield* solveHistorySteps(model, opt, cancelled);
    case 'staged': return solveStaged(model, opt, cancelled);
    case 'nl-static': return solveNLStatic(model, opt, cancelled);
    case 'nl-history': return solveNLHistory(model, opt, cancelled);
  }
}
export { ModelError };
export type { V3 };
