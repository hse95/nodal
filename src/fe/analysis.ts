/**
 * Analyses: model checks, linear static, second-order (P-Delta and P-delta),
 * linear buckling, modal, and geometrically nonlinear cable analysis.
 * Everything here is synchronous and DOM-free so it runs unchanged inside a
 * Web Worker (the app) and in Node (tests and CI).
 */
import { FEModel, nodeXYZ, nodeCount } from './model';
import { FESystem, FEResult, CaseResult, CaseLoads, ModeResult, ModelError, superpose, now } from './system';
import { SymCSC, Factor, jacobiEigen, denseCholesky } from './sparse';
import { dist, V3 } from '../geom/vec';
import { CorotElement, corotForces, corotTangent, localK7, expSO3, mm } from './corot';
import { matVec, endForces } from './beam';
import { solvePushover } from './pushover';
import { solveSpectrumSteps, solveHistorySteps } from './dynamics';
import { runSerial, runParts, definePart, solveAll, Steps } from './parallel';
import { fronts } from './fronts';

export interface AnalysisOptions {
  kind: 'static' | 'second-order' | 'buckling' | 'modal' | 'nonlinear' | 'pushover' | 'spectrum' | 'history';
  /** Load case or combination used by second-order, buckling and nonlinear runs ('' = every combination, or every case when there are none). */
  loadSet?: string;
  modes?: number;
  consistentMass?: boolean;
  tol?: number;
  maxIter?: number;
  steps?: number;
  arcLength?: boolean;
  /** Nonlinear: a displacement to record along the load path (node index and DOF 0..5), as a third column of `path`. */
  monitor?: { node: number; dof: number };
  /** Pushover: gravity load set applied first, lateral pattern (uniform, triangular, mode, or a load set name), direction ("x", "-y", …), control node, target displacement of the control node, smallest tangent stiffness as a fraction of the initial one, P-Δ from the gravity axial forces, and the largest number of steps. */
  gravity?: string; pattern?: string; direction?: string; control?: number; target?: number; minStiffness?: number; pDelta?: boolean; maxSteps?: number;
  /** Response spectrum: modal combination, damping ratio (CQC and time history), scale factor on Sa, ASCE 7-16 parameters (g, g, s) or a table of (period, Sa in g). */
  combination?: 'SRSS' | 'CQC'; damping?: number; scale?: number; SDS?: number; SD1?: number; TL?: number; table?: number[][];
  /** Time history: record rows (time, value), input ("ground" for a ground acceleration in g, or a load set scaled by the record), time step, duration, Rayleigh periods, number of stored frames. */
  record?: number[][]; input?: string; dt?: number; duration?: number; periodA?: number; periodB?: number; frames?: number;
}

// ---- model checks ---------------------------------------------------------------
/** Checks that can be made before any matrix is built. Throws ModelError for fatal problems; returns warnings. */
export function checkModel(m: FEModel): string[] {
  const warn: string[] = [];
  const nn = nodeCount(m);
  if (m.beams.length + m.shells.length + (m.springs ?? []).length + (m.solids ?? []).length + (m.links ?? []).length === 0) throw new ModelError('The model has no elements. Connect line, shell or spring elements to the Assemble component.');
  if (m.supports.length === 0) throw new ModelError('The model has no supports, so it can move freely. Add at least one Support component.');
  const zero = m.beams.filter(b => b.n[0] === b.n[1]);
  if (zero.length) throw new ModelError(`${zero.length} line element(s) have zero length (start and end merge into one node), e.g. element "${zero[0].id}". Remove them or reduce the merge tolerance.`);
  const badShell = m.shells.filter(s => new Set(s.n).size !== s.n.length);
  if (badShell.length) throw new ModelError(`${badShell.length} shell element(s) are degenerate (two corners merge into one node), e.g. "${badShell[0].id}". Use a finer merge tolerance or a cleaner mesh.`);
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

const axialOf = (c: CaseResult, nb: number): Float64Array => { const N = new Float64Array(nb); for (let e = 0; e < nb; e++) N[e] = (c.beamQ[12 * e + 6] - c.beamQ[12 * e]) / 2; return N; };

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
  const out: CaseLoads = { F: Float64Array.from(c.F), feq: Float64Array.from(c.feq), w: c.w };
  sys.model.beams.forEach((_b, e) => {
    const pre = sys.effPre(e);
    if (pre === 0 || (scale && scale[e] !== 1)) return;
    const f = new Array<number>(12).fill(0); f[0] = pre; f[6] = -pre;
    out.feq[12 * e] += pre; out.feq[12 * e + 6] -= pre;
    const B = sys.B[e], dofs = sys.elementDofs(e);
    for (let j = 0; j < 12; j++) out.F[dofs[j]] += B[0][j] * f[0] + B[6][j] * f[6];
  });
  return out;
}
const SLACK = 1e-9;
/** One load set with tension-/compression-only members: iterate on the set of active members. */
function solveUnilateral(sys: FESystem, name: string, base: CaseLoads, maxIter = 60): CaseResult {
  const scale = new Float64Array(sys.nb).fill(1);
  let last: { u: Float64Array; loads: CaseLoads } | null = null, it = 0;
  for (it = 1; it <= maxIter; it++) {
    const loads = addPretension(sys, base, scale);
    const f = sys.factor(sys.assembleK(scale), 'With the slack members removed, the structure');
    const u = sys.expand(f.solve(sys.rhs(loads.F)));
    f.dispose?.();
    last = { u, loads };
    let changed = false;
    for (const e of sys.unilateral) {
      const b = sys.model.beams[e], kin = sys.kin[e], dofs = sys.elementDofs(e);
      // Axial force the member would carry if it were active.
      let ext = 0;
      for (let j = 0; j < 12; j++) ext += (sys.B[e][6][j] - sys.B[e][0][j]) * u[dofs[j]];
      const N = kin.k[0][0] * ext + sys.effPre(e) - (base.feq[12 * e + 6] - base.feq[12 * e]) / 2;
      const want = b.type === 'compression' ? N < 0 : N > 0;
      if (want !== (scale[e] === 1)) { scale[e] = want ? 1 : SLACK; changed = true; }
    }
    if (!changed) break;
  }
  if (it > maxIter) sys.messages.push(`Load set "${name}": the set of active tension/compression-only members did not settle after ${maxIter} iterations; results are from the last iteration.`);
  return sys.recover(name, last!.u, last!.loads, { scale, iterations: Math.min(it, maxIter) });
}

/** What one part of an analysis (a load set) returns: its result, and the warnings made on the way. */
interface SetResult { c: CaseResult; messages: string[]; path?: number[][] }
/** Run one load set and take its warnings out of the system's list, so that they can be added in the order of the sets wherever they were made. */
function oneSet(sys: FESystem, run: () => CaseResult): SetResult { const n = sys.messages.length, c = run(); return { c, messages: sys.messages.splice(n) }; }
const gatherSets = (sys: FESystem, rs: SetResult[]): CaseResult[] => rs.map(r => { sys.messages.push(...r.messages); return r.c; });
/** Rough memory of a system and one factor in a helper. */
const helperBytes = (sys: FESystem, K: SymCSC): number => 1e7 + 6000 * sys.nb + 17000 * sys.ns + 40 * K.nnz + 10 * fronts(K).stored;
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
    cases = solveAll(f, loads.map(c => sys.rhs(c.F))).map((x, i) => sys.recover(model.cases[i], sys.expand(x), loads[i]));
    for (const cb of model.combos) cases.push(superpose(cb.name, cases.slice(0, model.cases.length), cb.factors));
    sys.stats.tSolve = now() - ts;
  } else {
    // Unilateral members make the problem nonlinear, so superposition is not valid: each set is solved on its own.
    const sets = staticSets(sys, loads);
    cases = gatherSets(sys, yield* runParts(UNILATERAL_SET, { model }, sets.map((_, i) => i), i => oneSet(sys, () => solveUnilateral(sys, sets[i].name, sets[i].loads)), { bytes: helperBytes(sys, sys.pattern) }));
    sys.notes.push('The model contains tension-only, compression-only or cable members: every load case and combination was solved separately (no superposition).');
  }
  if (sys.stats.inactiveDofs) sys.notes.push(`${sys.stats.inactiveDofs} degrees of freedom without any stiffness (e.g. rotations at pure truss nodes) were switched off automatically.`);
  for (const c of cases) if (c.equilibrium.relError > 1e-6) sys.messages.push(`Load set "${c.name}": equilibrium check is off by ${(c.equilibrium.relError * 100).toExponential(2)} %. The model may be ill-conditioned.`);
  return sys.finish('static', cases, [], t0);
}

// ---- second-order -------------------------------------------------------------------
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
export const solveSecondOrder = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveSecondOrderSteps(model, opt, cancelled));
export function* solveSecondOrderSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), warn = checkModel(model);
  const sys = new FESystem(model, cancelled);
  sys.messages.push(...warn);
  if (sys.unilateral.length) sys.messages.push('Tension/compression-only members are treated as ordinary two-way truss members in second-order analysis.');
  const loads = sys.buildLoads(true), K = sys.assembleK(), f0 = yield* sys.factorP(K), sets = loadSets(sys, loads, opt.loadSet);
  // Linear solutions, the start of every iteration.
  const items = solveAll(f0, sets.map(s => sys.rhs(s.loads.F))).map((x0, i) => ({ i, x0 }));
  f0.dispose?.();
  let cases: CaseResult[] = [];
  if (sets.length > 1 && helperBytes(sys, K) < SHARE_SETS) cases = gatherSets(sys, yield* runParts(SECOND_ORDER_SET, { model, opt }, items, ({ i, x0 }) => oneSet(sys, () => runSerial(secondOrderSet(sys, K, x0, sets[i], opt))), { bytes: helperBytes(sys, K) }));
  else for (const { i, x0 } of items) cases.push(yield* secondOrderSet(sys, K, x0, sets[i], opt));
  return sys.finish('second-order', cases, [], t0);
}
/** The iteration for one load set. */
function* secondOrderSet(sys: FESystem, K: SymCSC, x0: Float64Array, set: { name: string; loads: CaseLoads }, opt: AnalysisOptions): Steps<CaseResult> {
  const tol = opt.tol ?? 1e-8, maxIter = opt.maxIter ?? 50;
  {
    const b = sys.rhs(set.loads.F);
    let u = sys.expand(x0);
    let res = sys.recover(set.name, u, set.loads), it = 0, converged = false;
    for (it = 1; it <= maxIter; it++) {
      const N = axialOf(res, sys.nb);
      const Kt = K.axpy(1, sys.assembleKg(N, res.shellS));
      const f = yield* sys.factorRawP(Kt);
      if (f.zeroPivots.length || f.negativePivots > 0) {
        f.dispose?.();
        throw new ModelError(`Load set "${set.name}" is at or above the elastic buckling load of the structure, so a second-order equilibrium state does not exist. Run a buckling analysis to see the critical load factor.`);
      }
      const un = sys.expand(f.solve(b));
      f.dispose?.();
      let dn = 0, nn = 0;
      for (let i = 0; i < un.length; i++) { dn += (un[i] - u[i]) ** 2; nn += un[i] ** 2; }
      u = un;
      res = sys.recover(set.name, u, set.loads, { axial: N, iterations: it });
      if (Math.sqrt(dn) <= tol * Math.sqrt(nn) + 1e-300) { converged = true; break; }
    }
    if (!converged) sys.messages.push(`Load set "${set.name}": second-order iteration did not converge in ${maxIter} iterations.`);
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
export function subspaceIteration(K: SymCSC, fK: Factor, B: SymCSC, p: number, cancelled?: () => boolean): { values: number[]; vectors: Float64Array[]; iterations: number } {
  const n = K.n;
  if (n === 0) return { values: [], vectors: [], iterations: 0 };
  let q = Math.min(n, Math.max(2 * p, p + 8));
  // Start block: B * ones, unit vectors on the largest B/K diagonal ratios, then pseudo-random fill.
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff - 0.5; };
  let X: Float64Array[] = [];
  for (let j = 0; j < q; j++) { const x = new Float64Array(n); for (let i = 0; i < n; i++) x[i] = j === 0 ? 1 : rnd(); X.push(x); }
  let prev: number[] = [], values: number[] = [], it = 0;
  const dotv = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < n; i++) s += a[i] * b[i]; return s; };
  for (it = 1; it <= 80; it++) {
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
    if (q === 0) return { values: [], vectors: [], iterations: it };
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
    for (let i = 0; i < m && done; i++) if (!(Math.abs(values[i] - prev[i]) <= 1e-10 * Math.abs(values[i]))) done = false;
    prev = values.slice();
    if (done) break;
  }
  const keep = values.map((val, i) => ({ val, i })).filter(o => Number.isFinite(o.val)).slice(0, p);
  return { values: keep.map(o => o.val), vectors: keep.map(o => X[o.i]), iterations: it };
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
  const t0 = now(), warn = checkModel(model);
  const sys = new FESystem(model, cancelled);
  sys.messages.push(...warn);
  const loads = sys.buildLoads(true), K = sys.assembleK(), f = yield* sys.factorP(K);
  const set = loadSets(sys, loads, opt.loadSet)[0];
  const ref = sys.recover(set.name, sys.expand(f.solve(sys.rhs(set.loads.F))), set.loads);
  const Kg = sys.assembleKg(axialOf(ref, sys.nb), ref.shellS);
  let any = false; for (let i = 0; i < Kg.val.length; i++) if (Kg.val[i] !== 0) { any = true; break; }
  if (!any) throw new ModelError(`Load set "${set.name}" produces no axial or membrane forces, so there is nothing to buckle.`);
  const B = K.like(); for (let i = 0; i < B.val.length; i++) B.val[i] = -Kg.val[i];
  const ts = now();
  const eig = subspaceIteration(K, f, B, opt.modes ?? 6, cancelled);
  sys.stats.tSolve = now() - ts;
  if (!eig.values.length) throw new ModelError(`Load set "${set.name}" only puts the structure in tension: no positive buckling load factor exists.`);
  const modes: ModeResult[] = eig.values.map((val, i) => ({ value: val, shape: modeShape(sys, eig.vectors[i]), label: `Mode ${i + 1}: load factor ${val.toPrecision(6)}` }));
  if (modes[0].value < 1) sys.messages.push(`The first buckling load factor is ${modes[0].value.toPrecision(4)} (< 1): load set "${set.name}" exceeds the elastic critical load.`);
  return sys.finish('buckling', [ref], modes, t0, `, reference load set "${set.name}"`);
}

/** Natural frequencies and mode shapes: K phi = omega^2 M phi. */
export const solveModal = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveModalSteps(model, opt, cancelled));
export function* solveModalSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), warn = checkModel(model);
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
 * Robustness: slack cables give a singular tangent. The Newton step is then
 * regularized (K + mu*I, Levenberg–Marquardt style) and accepted only if it
 * lowers the total potential energy, which makes the iteration behave like a
 * safeguarded energy minimization for cable nets.
 */
interface NLState { u: Float64Array; R: Float64Array }
const NONLINEAR_SET = definePart('nonlinear-set', ({ model, opt }: { model: FEModel; opt: AnalysisOptions }) => { const s = nonlinearSetUp(model, opt); return (i: number) => s.solveSet(i); });
export const solveNonlinear = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveNonlinearSteps(model, opt, cancelled));
export function* solveNonlinearSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), { sys, count, start, solveSet } = nonlinearSetUp(model, opt, cancelled);
  const rs = yield* runParts(NONLINEAR_SET, { model, opt }, Array.from({ length: count }, (_, i) => i), solveSet, { bytes: helperBytes(sys, sys.pattern) });
  const out = sys.finish('nonlinear', gatherSets(sys, rs), [], t0);
  out.path = [start, ...rs.flatMap(r => r.path ?? [])];
  return out;
}
function nonlinearSetUp(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): { sys: FESystem; count: number; start: number[]; solveSet: (i: number) => SetResult } {
  const warn = checkModel(model);
  const sys = new FESystem(model, cancelled, true);
  sys.messages.push(...warn);
  const bars: number[] = [], corot: number[] = [], linearFrames: number[] = [];
  model.beams.forEach((b, e) => {
    if (b.type !== 'beam') bars.push(e);
    else if (b.rel.some((r, i) => r && i % 6 < 3)) linearFrames.push(e);       // released translations: kept linear
    else corot.push(e);
  });
  if (sys.ns) sys.notes.push('Shell elements are geometrically linear in this analysis; frame, truss and cable members follow large displacements.');
  if (sys.nk) sys.notes.push('Two-node springs are linear in this analysis: their stiffness acts in fixed axes and does not turn with the structure.');
  if (linearFrames.length) sys.notes.push(`${linearFrames.length} frame member(s) with released translations (for example an axial release) are kept geometrically linear in this analysis.`);
  if (bars.length === 0 && corot.length === 0) sys.messages.push('The model has no frame, truss or cable members, so the nonlinear analysis reduces to a linear one.');
  const loads = sys.buildLoads(false);
  const nSteps = Math.max(1, Math.round(opt.steps ?? 10)), tol = opt.tol ?? 1e-8, maxIter = opt.maxIter ?? 200;
  const ndof = 6 * sys.nn, neq = sys.neq, nn = sys.nn;
  const nonlinearSet = new Set([...bars, ...corot]);
  // Linear part of the stiffness (shells, springs, frames with released translations).
  const Klin = sys.assemble(e => (nonlinearSet.has(e) ? null : sys.Ke[e]));
  for (let i = 0; i < ndof; i++) if (sys.spring[i] > 0 && sys.eq[i] >= 0) Klin.add(sys.eq[i], sys.eq[i], sys.spring[i]);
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
      for (let d = 0; d < 6; d++) { const q = sys.eq[6 * n + d]; if (q < 0) continue; const dx = s * x[q]; st.u[6 * n + d] += dx; if (d >= 3) w[d - 3] = dx; }
      if (w[0] !== 0 || w[1] !== 0 || w[2] !== 0) st.R.set(mm(expSO3(w), Array.from(st.R.subarray(9 * n, 9 * n + 9))), 9 * n);
    }
  };
  const posOf = (st: NLState, n: number) => [X0[3 * n] + st.u[6 * n], X0[3 * n + 1] + st.u[6 * n + 1], X0[3 * n + 2] + st.u[6 * n + 2]];
  const rotOf = (st: NLState, n: number) => Array.from(st.R.subarray(9 * n, 9 * n + 9));

  /** Internal force (solver axes are taken as global here), tangent, strain energy and member forces at a configuration. */
  const evaluate = (st: NLState, wantK: boolean) => {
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
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
          const val = km * ex[i] * ex[j] + kgeo * ((i === j ? 1 : 0) - ex[i] * ex[j]);
          if (val === 0) continue;
          const ai = sys.eq[6 * a + i], aj = sys.eq[6 * a + j], bi = sys.eq[6 * b + i], bj = sys.eq[6 * b + j];
          if (j >= i) { Kt.add(ai, aj, val); Kt.add(bi, bj, val); }
          Kt.add(ai, bj, -val);
        }
      }
    });
    const cr = corotData.map(cd => {
      const [a, b] = cd.el.n, x1 = posOf(st, a), x2 = posOf(st, b), R1 = rotOf(st, a), R2 = rotOf(st, b);
      const res = corotForces(cd.el, x1, x2, R1, R2);
      energy += res.energy;
      for (let i = 0; i < 12; i++) fint[cd.dofs[i]] += res.f[i];
      if (Kt) {
        const K = corotTangent(cd.el, x1, x2, R1, R2), eqs = cd.dofs.map(d => sys.eq[d]);
        for (let i = 0; i < 12; i++) { if (eqs[i] < 0) continue; for (let j = 0; j < 12; j++) if (eqs[j] >= eqs[i] && K[i][j] !== 0) Kt.add(eqs[i], eqs[j], K[i][j]); }
      }
      return res;
    });
    return { fint, Kt, energy, Nbar, cr };
  };
  if (sys.nodeAxes.size && (bars.length || corot.length)) sys.messages.push('Rotated supports are treated as global-axis supports for frame, truss and cable members in nonlinear analysis.');

  const freeOf = (full: Float64Array) => { const b = new Float64Array(neq); for (let i = 0; i < ndof; i++) if (sys.eq[i] >= 0) b[sys.eq[i]] = full[i]; return b; };
  const norm = (a: Float64Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s); };
  const mon = opt.monitor && opt.monitor.node >= 0 && opt.monitor.node < nn ? 6 * opt.monitor.node + opt.monitor.dof : -1;
  let path: number[][] = [];
  const record = (lam: number, uu: Float64Array) => path.push(mon >= 0 ? [lam, norm(freeOf(uu)), uu[mon]] : [lam, norm(freeOf(uu))]);

  const solveOne = (set: { name: string; loads: CaseLoads }): CaseResult => {
    const Fext = set.loads.F, Ff = freeOf(Fext), fn = Math.max(norm(Ff), 1e-12);
    let state: NLState = { u: new Float64Array(ndof), R: identity() };
    let totalIt = 0, lambda = 0;
    const trial = (x: Float64Array, s: number) => { const t = copyState(state); apply(t, x, s); return t; };
    // Rotational load terms use the accumulated rotation increments (exact for rotations about one fixed axis).
    const potential = (uu: Float64Array, lam: number, energy: number) => { let w = 0; for (let i = 0; i < ndof; i++) w += Fext[i] * uu[i]; return energy - lam * w; };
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
      let mu = 0;
      for (let step = 1; step <= nSteps; step++) {
        if (cancelled?.()) throw new Error('Analysis cancelled');
        lambda = step / nSteps;
        let converged = false;
        for (let it = 0; it < maxIter; it++) {
          totalIt++;
          const st = evaluate(state, true);
          const r = new Float64Array(neq); const fi = freeOf(st.fint);
          for (let i = 0; i < neq; i++) r[i] = lambda * Ff[i] - fi[i];
          if (norm(r) <= tol * fn && it > 0) { converged = true; break; }
          if (norm(r) <= 1e-13 * fn) { converged = true; break; }
          const fr = factorReg(st.Kt!, mu); mu = fr.mu;
          const du = fr.f.solve(r); fr.f.dispose?.();
          // Backtracking on the total potential energy.
          const P0 = potential(state.u, lambda, st.energy);
          let alpha = 1, ok = false;
          for (let ls = 0; ls < 30; ls++) {
            const ut = trial(du, alpha), et = evaluate(ut, false);
            if (potential(ut.u, lambda, et.energy) <= P0 + 1e-14 * Math.abs(P0)) { ok = true; break; }
            alpha /= 2;
          }
          if (!ok) { mu = mu === 0 ? 1e-8 : mu * 10; continue; }
          apply(state, du, alpha);
          if (alpha === 1) mu = mu < 1e-12 ? 0 : mu / 10; else if (alpha < 0.25) mu = mu === 0 ? 1e-8 : mu * 2;
        }
        if (!converged) { sys.messages.push(`Load set "${set.name}": Newton iteration did not converge at load step ${step} of ${nSteps}. Try more load steps.`); break; }
        record(lambda, state.u);
      }
    } else {
      // Cylindrical arc-length: constraint |du_step| = dl, root choice by the angle with the previous step.
      let dl = 0, dl0 = 0; let prevStep: Float64Array | null = null;
      const maxSteps = nSteps * 40;
      for (let step = 1; step <= maxSteps && lambda < 1 - 1e-12; step++) {
        if (cancelled?.()) throw new Error('Analysis cancelled');
        const st = evaluate(state, true), fr = factorReg(st.Kt!, 0);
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
          const s2 = evaluate(state, true), fi = freeOf(s2.fint);
          const r = new Float64Array(neq); for (let i = 0; i < neq; i++) r[i] = lam * Ff[i] - fi[i];
          if (norm(r) <= tol * fn) { ok = true; break; }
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
          const st = evaluate(state, true), fi = freeOf(st.fint), r = new Float64Array(neq);
          for (let i = 0; i < neq; i++) r[i] = Ff[i] - fi[i];
          if (norm(r) <= tol * fn) break;
          const fe = factorReg(st.Kt!, 0).f; apply(state, fe.solve(r), 1); fe.dispose?.();
        }
        lambda = 1;
        record(1, state.u);
      }
      if (lambda < 1 - 1e-6) sys.messages.push(`Load set "${set.name}": the arc-length path was followed to load factor ${lambda.toPrecision(4)} in ${maxSteps} steps (the full load was not reached). The path may contain a limit point below the applied load; see the load-displacement history.`);
    }
    // Recover results: linear elements through the standard route, bars and co-rotational frames from their own state.
    const u = state.u;
    const lf = opt.arcLength ? lambda : 1;
    const scaled: CaseLoads = { F: Fext.map(x => x * lf) as Float64Array, feq: set.loads.feq.map(x => x * lf) as Float64Array, w: set.loads.w };
    const res = sys.recover(set.name, u, scaled);
    const fin = evaluate(state, false);
    barData.forEach((bd, k) => { const o = 12 * bd.e; res.beamQ.fill(0, o, o + 12); res.beamQ[o] = -fin.Nbar[k]; res.beamQ[o + 6] = fin.Nbar[k]; });
    corotData.forEach((cd, k) => {
      const kin = sys.kin[cd.e], p = fin.cr[k].p, feq = Array.from(scaled.feq.subarray(12 * cd.e, 12 * cd.e + 12));
      let d = [0, 0, 0, p[1], p[2], p[3], p[0], 0, 0, p[4], p[5], p[6]];
      if (kin.Tc) { d = matVec(kin.Tc, d); kin.released.forEach((ci, a) => { let s = 0; kin.released.forEach((cj, bb) => { s += kin.kccInv![a][bb] * feq[cj]; }); d[ci] += s; }); }
      res.beamQ.set(endForces(kin, d, feq), 12 * cd.e);
    });
    const react = [0, 0, 0], applied = [0, 0, 0];
    res.reactions.fill(0);
    for (let i = 0; i < ndof; i++) {
      if (sys.fixed[i] === 1) res.reactions[i] = fin.fint[i] - scaled.F[i];
      else if (sys.spring[i] > 0) res.reactions[i] = -sys.spring[i] * u[i];
      if (i % 6 < 3) { applied[i % 6] += scaled.F[i]; react[i % 6] += res.reactions[i]; }
    }
    const err = Math.hypot(applied[0] + react[0], applied[1] + react[1], applied[2] + react[2]);
    // Relative to the force level in the structure, with moments divided by the size of the model: the applied force
    // can be zero (a pure moment load), and in pure bending so are the nodal forces.
    let fLevel = Math.max(Math.hypot(...applied), Math.hypot(...react));
    for (let i = 0; i < ndof; i++) fLevel = Math.max(fLevel, (Math.abs(fin.fint[i]) + Math.abs(scaled.F[i])) / (i % 6 < 3 ? 1 : size));
    res.equilibrium = { applied, reactions: react, error: err, relError: err / Math.max(fLevel, 1e-300), maxResidual: 0 };
    res.iterations = totalIt;
    return res;
  };
  const sets = loadSets(sys, loads, opt.loadSet);
  return { sys, count: sets.length, start: mon >= 0 ? [0, 0, 0] : [0, 0], solveSet: i => { path = []; const r = oneSet(sys, () => solveOne(sets[i])); return { ...r, path }; } };
}
function dotN(a: Float64Array, b: Float64Array): number { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; }

export const runAnalysis = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(analysisSteps(model, opt, cancelled));
/** The analysis as steps, some of which may be done on several cores (parallel.ts). */
export function* analysisSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  switch (opt.kind) {
    case 'static': return yield* solveStaticSteps(model, cancelled);
    case 'second-order': return yield* solveSecondOrderSteps(model, opt, cancelled);
    case 'buckling': return yield* solveBucklingSteps(model, opt, cancelled);
    case 'modal': return yield* solveModalSteps(model, opt, cancelled);
    case 'nonlinear': return yield* solveNonlinearSteps(model, opt, cancelled);
    case 'pushover': return solvePushover(model, opt, cancelled);
    case 'spectrum': return yield* solveSpectrumSteps(model, opt, cancelled);
    case 'history': return yield* solveHistorySteps(model, opt, cancelled);
  }
}
export { ModelError };
export type { V3 };
