/**
 * Assembly of the global system and the linear static solution.
 *
 * DOF layout: 6 per node [ux, uy, uz, rx, ry, rz]. Nodes with a rotated
 * support carry their DOFs in the support's own axes; the rotation is folded
 * into each element's B matrix so the rest of the code does not need to know.
 *
 * DOFs that receive no stiffness from any element (for example the rotations
 * of a node that only truss bars meet at) are switched off automatically and
 * reported in the statistics. Everything else that is singular is reported as
 * a mechanism with the node and direction concerned.
 */
import { badResult } from './finite';
import { FEModel, FEBeam, nodeXYZ, nodeCount } from './model';
import { BeamKin, beamKinematics, Mat, matVec, tMatVec, congruence, lineLoadVector, localDisplacements, endForces, zeros, localGeometric, localMass } from './beam';
import { ShellGeom, shellGeometry, shellLocalK, shellTransform, shellNodalAreas, shellStress, shellGeometric, shellMass } from './shell';
import { SymCSC, buildPattern, Factor } from './sparse';
import { factorize, solverKernel } from './factor';
import { factorStep, coreUse, Steps } from './parallel';
import { chooseOrdering, orderingOptions } from './ordering';
import { initialStiffness, linkLength, linkPattern, linkStiffness } from './links';
import { diaphragmTerms, heldReactions, floorStiffness, ConstraintError, DiaphragmData, Term } from './constraints';
import { floorMassShift } from './mass';
import { SolidOp, SolidShapeError, solidOperator, solidGaussStress, solidNodeStress, solidGeometric, solidMass, solidSlots, solidX, solidFaces, faceVectors, lame } from './solid';
import { Tet10, LARGE_MESH } from './tet10';
import { addCouplings, CouplingError } from './faces';
import { wantsIterative, iterativeFactor } from './solid-solver';
import { v, len, V3 } from '../geom/vec';

export interface SolveStats {
  nodes: number; lineElements: number; shellElements: number; solidElements?: number; dofs: number; freeDofs: number; inactiveDofs: number;
  nnzK: number; nnzL: number; ordering: string;
  /** Kernel that did the last factorization ('WebAssembly', 'TypeScript (supernodal)' or the reference). */
  kernel: string;
  tAssemble: number; tFactor: number; tSolve: number; tTotal: number;
  /** Processor cores used (1 when the work was not shared). */
  cores?: number;
  /** Nodes added inside members that were divided for this analysis (refine.ts). */
  divided?: number;
}
export interface Equilibrium { applied: number[]; reactions: number[]; error: number; relError: number; maxResidual: number }
export interface CaseResult {
  name: string;
  u: Float64Array;          // 6 per node, global axes
  reactions: Float64Array;  // 6 per node, global axes (zero where unsupported)
  beamQ: Float64Array;      // 12 local end forces per line element
  beamD: Float64Array;      // 12 local end displacements per line element
  beamW: Float64Array;      // 6 per line element: local distributed load at start (3) and end (3)
  shellS: Float64Array;     // 8 per shell: Nx, Ny, Nxy, Mx, My, Mxy, Qx, Qy (local, center)
  /** 6 per two-node spring: force and moment carried, in the spring's axes (end b relative to end a: tension positive). */
  springF?: Float64Array;
  /** Per rigid diaphragm: geometric stiffness of its rotation about Z from the forces that act in its plane (see constraints.ts, floorStiffness). */
  floorK?: number[];
  /** 6 per solid: mean stress xx, yy, zz, xy, yz, zx (global axes). */
  solidS?: Float64Array;
  /** 6 per place of solidSlots(model): stresses at the nodes, averaged over the solids of one material that meet there. */
  solidN?: Float64Array;
  equilibrium: Equilibrium;
  /** Second-order results: the axial force of each line element in its geometric stiffness. Section moments then include N times the deflection (post.ts). */
  axial?: Float64Array;
  /** Pushover with P-Δ: displacements and loads of the line elements before the push. The geometric stiffness acts on what comes after them. */
  axialFrom?: { beamD: Float64Array; beamW: Float64Array };
  /** 0 where a tension-/compression-only member is slack in this case. */
  active: Uint8Array | null;
  iterations: number;
  /** Members that were divided for this analysis: the same case on the shorter elements, for section forces and deflections inside a member (refine.ts). */
  fine?: FineCase;
  /** Set when the analysis stopped before the full load: what was reached. The name of the case then says so too, and `of` keeps the plain name. */
  partial?: string; reached?: number; of?: string;
}
export interface ModeResult { value: number; shape: Float64Array; label: string; fine?: FineMode }
import type { FineCase, FineMode } from './refine';
import type { PushoverInfo } from './pushover';
import type { SpectrumInfo, HistoryInfo } from './dynamics';
import type { StagedInfo } from './staged';
import type { NLInfo } from './nonlinear';
export interface FEResult {
  k: 'result';
  kind: 'static' | 'second-order' | 'buckling' | 'modal' | 'nonlinear' | 'pushover' | 'spectrum' | 'history' | 'staged';
  model: FEModel;
  cases: CaseResult[];
  modes: ModeResult[];
  stats: SolveStats;
  /** Warnings that the user should read. */
  messages: string[];
  /** Errors that leave only a part of the results, for example a nonlinear analysis that did not reach the full load. */
  errors?: string[];
  /** Why the analysis ended before its planned end (a record or a push that stops): the results up to there are valid, but not for a design check. */
  incomplete?: string;
  /** Informational remarks (not warnings). */
  notes: string[];
  /** Load-displacement history for nonlinear runs: [load factor, displacement norm]; for pushover: [load factor, base shear, control displacement]. */
  path?: number[][];
  /** Pushover results: capacity curve, hinges and why the analysis stopped. */
  pushover?: PushoverInfo;
  /** Response spectrum results: modal participation and the combined base shear. */
  spectrum?: SpectrumInfo;
  /** Time history results: the response at the monitored node and the base shear at every time step. */
  history?: HistoryInfo;
  /** Staged construction: the stages, and what is in place in every case. */
  staged?: StagedInfo;
  /** Buckling with warping and twist: how the frame members turn in every mode (stability/frame.ts). */
  twist?: import('../stability/frame').TwistInfo;
  /** Set by the direct analysis method (design/direct.ts). */
  direct?: import('../design/direct').DirectInfo;
  /** Demand over capacity of every line element from a design component, shown by the Result View instead of the simplified utilization. */
  design?: { title: string; util: number[] };
  /** Nonlinear static and nonlinear time history results: loops of links and sections, energies, convergence (see nonlinear.ts). */
  nl?: NLInfo;
  summary: string;
}
export class ModelError extends Error {}
/** For design checks: a result that did not reach its full load would show a member as safe under loads that were never applied. */
export function refusePartial(r: FEResult): void { const why = r.errors?.[0] ?? (r.incomplete ? `The analysis ended early: ${r.incomplete}.` : ''); if (why) throw new ModelError(`The design check needs the full loads, but this result is only partial. ${why}`); }

const DOF_NAMES = ['translation in X', 'translation in Y', 'translation in Z', 'rotation about X', 'rotation about Y', 'rotation about Z'];
/** ux, uy or rz among the six directions of a node. */
const isPlane = (i: number): boolean => { const d = i % 6; return d < 2 || d === 5; };
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** End forces of an element with its own (nonlinear) state: local values for the results, and the nodal forces in solver axes (member loads not included). */
export interface ElementState { q: number[]; f: ArrayLike<number> }
/** `sT` holds the temperature change of each solid element (only when there is one). */
export interface CaseLoads { F: Float64Array; feq: Float64Array; w: Float64Array; sT?: Float64Array }

/**
 * The ordering and the sparsity pattern of the last models. A model whose elements, supports and constraints join the same
 * degrees of freedom (another load, section, material or shape: a slider that is dragged, the passes of the sizing, the designs
 * of the optimizer) gets them again, and with them the symbolic analysis and the division over the cores, which are kept with the pattern.
 */
interface Layout { solids: number; nodes: number[][]; fixed: Uint8Array; terms: string; perm: Int32Array; name: string; pattern: SymCSC; force: string }
const layouts: Layout[] = [];
const termsKey = (s: FESystem): string => (s.terms.size ? JSON.stringify([...s.terms].map(([i, ts]) => [i, ts.map(t => [t.d, t.c])])) : '');
function findLayout(s: FESystem): Layout | undefined {
  const terms = termsKey(s);
  const i = layouts.findIndex(l => l.force === orderingOptions.force && l.solids === s.nv && l.nodes.length === s.elNodes.length && l.fixed.length === s.fixed.length && l.terms === terms && l.fixed.every((f, k) => f === s.fixed[k])
    && l.nodes.every((a, e) => { const b = s.elNodes[e]; if (a.length !== b.length) return false; for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return false; return true; }));
  if (i > 0) layouts.unshift(...layouts.splice(i, 1));
  return i < 0 ? undefined : layouts[0];
}
function keepLayout(s: FESystem, perm: Int32Array, name: string): void {
  layouts.unshift({ solids: s.nv, nodes: s.elNodes.map(n => [...n]), fixed: s.fixed.slice(), terms: termsKey(s), perm, name, pattern: new SymCSC(s.neq, s.pattern.colPtr, s.pattern.rowIdx, new Float64Array(0)), force: orderingOptions.force });
  // The last three, or fewer when they are large.
  let nnz = 0; for (let i = 0; i < layouts.length; i++) { nnz += layouts[i].pattern.nnz; if (i > 0 && (i > 2 || nnz > 4e6)) { layouts.length = i; break; } }
}

export class FESystem {
  readonly nn: number; readonly nb: number; readonly ns: number;
  /** Two-node springs, then links (with their elastic stiffness): element indices nb + ns ... nb + ns + nk - 1. */
  readonly nk: number;
  /** Solids come last: element indices n3 ... n3 + nv - 1. They have three DOFs per node (translations only). */
  readonly nv: number; readonly n3: number;
  private readonly solidOps: (SolidOp | null)[] = [];
  readonly kin: BeamKin[] = [];
  readonly sgeom: ShellGeom[] = [];
  /** local <- solver-DOF transformation per element (beams first, then shells). */
  readonly B: Mat[] = [];
  /** local stiffness per element (beams: before release condensation). */
  readonly kl: Mat[] = [];
  /** element stiffness in solver DOFs. */
  readonly Ke: Mat[] = [];
  readonly elNodes: number[][] = [];
  readonly nodeAxes = new Map<number, number[]>();
  readonly fixed: Uint8Array;          // 0 free, 1 supported, 2 inactive (no stiffness), 3 constrained (follows other DOFs, see `terms`)
  readonly presc: Float64Array;
  readonly spring: Float64Array;
  /** Exact constraints (rigid diaphragms): a constrained DOF is a sum of coefficient x DOF. Empty for most models. */
  readonly terms: Map<number, Term[]>;
  readonly diaphragms: DiaphragmData[];
  /** Index of the rigid floor of every node that lies on one. */
  private readonly floorOf = new Map<number, number>();
  /** Equation number of every DOF, −1 when it has none (supported, inactive or constrained). Use gather() and expand() instead of reading it. */
  eq!: Int32Array;
  neq = 0;
  pattern!: SymCSC;
  readonly stats: SolveStats;
  readonly messages: string[] = [];
  readonly notes: string[] = [];
  /** Factorizations made for this analysis; released when it finishes. */
  private live: Factor[] = [];
  readonly unilateral: number[] = [];

  /**
   * @param keepBarTranslations nonlinear analyses keep the translations of truss/cable nodes active even when the
   *        linear stiffness in that direction is zero, because geometric stiffness appears once the bars carry force.
   * @param keepLinkDofs keeps every direction in which a link has a law (gaps, hooks and dampers have no elastic stiffness).
   */
  constructor(readonly model: FEModel, readonly cancelled: () => boolean = () => false, keepBarTranslations = false, keepLinkDofs = false) {
    const t0 = now();
    this.nn = nodeCount(model); this.nb = model.beams.length; this.ns = model.shells.length; this.nk = (model.springs ?? []).length + (model.links ?? []).length;
    this.nv = (model.solids ?? []).length; this.n3 = this.nb + this.ns + this.nk;
    const ndof = 6 * this.nn;
    this.fixed = new Uint8Array(ndof); this.presc = new Float64Array(ndof); this.spring = new Float64Array(ndof);
    for (const s of model.supports) {
      if (s.axes) this.nodeAxes.set(s.node, s.axes);
      for (let d = 0; d < 6; d++) {
        if (s.fix[d]) { this.fixed[6 * s.node + d] = 1; if (s.disp) this.presc[6 * s.node + d] = s.disp[d]; }
        else if (s.spring && s.spring[d] > 0) this.spring[6 * s.node + d] = s.spring[d];
      }
    }
    try { const c = diaphragmTerms(model); this.terms = c.terms; this.diaphragms = c.data; } catch (e) { if (e instanceof ConstraintError) throw new ModelError(e.message); throw e; }
    if (model.couplings?.length) try { addCouplings(model.couplings, this.terms, i => this.fixed[i] === 1, i => this.presc[i] !== 0, n => this.nodeAxes.has(n), n => { const p = nodeXYZ(model, n); return `(${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)})`; }); } catch (e) { if (e instanceof CouplingError) throw new ModelError(e.message); throw e; }
    for (const i of this.terms.keys()) this.fixed[i] = 3;
    this.diaphragms.forEach((g, i) => { for (const n of g.nodes) this.floorOf.set(n, i); });
    // Element kinematics and stiffness.
    model.beams.forEach((b, i) => {
      const kin = beamKinematics(model, b);
      this.kin.push(kin);
      const B = this.foldAxes(kin.B, b.n);
      this.B.push(B); this.kl.push(kin.k); this.Ke.push(congruence(kin.k, B)); this.elNodes.push(b.n);
      if (b.type === 'cable' || b.type === 'tension' || b.type === 'compression') this.unilateral.push(i);
    });
    // Shells of exactly the same shape, material and thickness share their matrices (a regular mesh then needs a small part of the memory and time).
    const same = new Map<string, { Kl: Mat; T: Mat; Ke: Mat }>();
    model.shells.forEach((s) => {
      const g = shellGeometry(s.n.map(i => nodeXYZ(model, i)));
      this.sgeom.push(g);
      const key = [s.mat, s.t, ...g.R, ...g.x, ...g.y, ...g.z].join();
      let q = same.get(key);
      if (!q) { const Kl = shellLocalK(g, model.materials[s.mat], s.t), T = shellTransform(g); q = { Kl, T, Ke: congruence(Kl, T) }; if (same.size < 1000) same.set(key, q); }
      const B = this.foldAxes(q.T, s.n);
      this.B.push(B); this.kl.push(q.Kl); this.Ke.push(B === q.T ? q.Ke : congruence(q.Kl, B)); this.elNodes.push(s.n);
    });
    // Two-node springs: k = diag(stiffness) in the spring axes; B takes nodal DOFs to the spring axes.
    // Links use the same transformation, with a stiffness that keeps the shear forces and end moments in equilibrium.
    const two = [...(model.springs ?? []).map(sp => {
      const kl = zeros(12);
      for (let d = 0; d < 6; d++) { kl[d][d] = sp.k[d]; kl[6 + d][6 + d] = sp.k[d]; kl[d][6 + d] = -sp.k[d]; kl[6 + d][d] = -sp.k[d]; }
      return { n: sp.n, axes: sp.axes, kl };
    }), ...(model.links ?? []).map(l => ({ n: l.n, axes: l.axes, kl: linkStiffness(l.laws.map(initialStiffness), linkLength(model, l)) }))];
    for (const sp of two) {
      const kl = sp.kl, Bs = zeros(12), A = sp.axes;
      for (let e = 0; e < 2; e++) for (const o of [0, 3]) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) Bs[6 * e + o + i][6 * e + o + j] = A[3 * i + j];
      const B = this.foldAxes(Bs, sp.n);
      this.B.push(B); this.kl.push(kl); this.Ke.push(congruence(kl, B)); this.elNodes.push(sp.n);
    }
    if (this.nv) this.addSolids();
    // Switch off DOFs without stiffness.
    const diag = new Float64Array(ndof);
    this.Ke.forEach((K, e) => { this.elementDofs(e).forEach((i, a) => { diag[i] += Math.abs(K[a][a]); }); });
    for (let i = 0; i < ndof; i++) diag[i] += this.spring[i];
    for (const [i, ts] of this.terms) for (const t of ts) diag[t.d] += t.c * t.c * diag[i];
    let maxDiag = 0; for (let i = 0; i < ndof; i++) maxDiag = Math.max(maxDiag, diag[i]);
    let inactive = 0;
    const barNode = new Uint8Array(this.nn);
    if (keepBarTranslations) for (const b of model.beams) if (b.type !== 'beam') { barNode[b.n[0]] = 1; barNode[b.n[1]] = 1; }
    const floorTurn = new Set(keepBarTranslations ? this.diaphragms.map(d => 6 * d.def.master + 5) : []);
    if (keepLinkDofs) (model.links ?? []).forEach((l, k) => {
      const e = this.nb + this.ns + (model.springs ?? []).length + k, P = congruence(linkPattern(l, linkLength(model, l)), this.B[e]);
      this.elementDofs(e).forEach((i, a) => { if (P[a][a] > 1e-12) { diag[i] = Math.max(diag[i], maxDiag || 1); for (const t of this.terms.get(i) ?? []) diag[t.d] = Math.max(diag[t.d], maxDiag || 1); } });
    });
    for (let i = 0; i < ndof; i++) {
      if (this.fixed[i] || diag[i] > 1e-14 * maxDiag) continue;
      if (i % 6 < 3 && barNode[Math.floor(i / 6)] || floorTurn.has(i)) continue;
      this.fixed[i] = 2; inactive++;
    }
    // Fill-reducing node ordering, then equation numbers.
    const known = findLayout(this);
    const adjSets: Set<number>[] = Array.from({ length: known ? 0 : this.nn }, () => new Set<number>());
    if (!known) for (const nd of this.elNodes) for (const a of nd) for (const b of nd) if (a !== b) adjSets[a].add(b);
    if (!known && this.terms.size) for (const nd of this.elNodes) {
      const all = new Set(nd);
      for (const n of nd) for (const d of model.couplings?.length ? [0, 1, 2, 3, 4, 5] : [0, 1, 5]) for (const t of this.terms.get(6 * n + d) ?? []) all.add(Math.floor(t.d / 6));
      if (all.size > nd.length) for (const a of all) for (const b of all) if (a !== b) adjSets[a].add(b);
    }
    const adj = adjSets.map(s => [...s]);
    const { perm, name: ordering } = known ?? chooseOrdering(this.nn, adj);
    this.eq = new Int32Array(ndof).fill(-1);
    for (let k = 0; k < this.nn; k++) { const n = perm[k]; for (let d = 0; d < 6; d++) if (!this.fixed[6 * n + d]) this.eq[6 * n + d] = this.neq++; }
    this.pattern = known?.pattern.like() ?? buildPattern(this.neq, this.elNodes.map((_, e) => this.reducedEqs(this.elementDofs(e)).eqs));
    if (!known) keepLayout(this, perm, ordering);
    this.stats = {
      nodes: this.nn, lineElements: this.nb, shellElements: this.ns, ...(this.nv ? { solidElements: this.nv } : {}), dofs: ndof, freeDofs: this.neq, inactiveDofs: inactive,
      nnzK: this.pattern.nnz, nnzL: 0, ordering, kernel: '', tAssemble: now() - t0, tFactor: 0, tSolve: 0, tTotal: 0,
    };
  }

  /** Express the columns of B that belong to rotated-support nodes in the support axes (u_global = Q^T u_support). */
  private foldAxes(B: Mat, nodes: number[]): Mat {
    if (!nodes.some(n => this.nodeAxes.has(n))) return B;
    const out = B.map(r => [...r]);
    nodes.forEach((n, a) => {
      const Q = this.nodeAxes.get(n);
      if (!Q) return;
      for (const off of [6 * a, 6 * a + 3]) for (let i = 0; i < B.length; i++) {
        const r = [B[i][off], B[i][off + 1], B[i][off + 2]];
        for (let j = 0; j < 3; j++) out[i][off + j] = r[0] * Q[3 * j] + r[1] * Q[3 * j + 1] + r[2] * Q[3 * j + 2];
      }
    });
    return out;
  }
  /** Element matrices of the solids. Elements of the same shape, size and material (structured meshes) share one set. */
  private addSolids(): void {
    const m = this.model, shared = new Map<string, SolidOp>();
    if (this.lean = m.solids!.length > LARGE_MESH && m.solids!.every(s => s.n.length === 10)) { this.leanSolids(); return; }
    for (const s of m.solids!) {
      const X = solidX(m, s), rel = X.flatMap(p => p.map((x, i) => x - X[0][i])), size = Math.max(...rel.map(Math.abs)) || 1;
      const key = `${s.mat}|${size.toPrecision(11)}|${rel.map(x => Math.round(x / size * 1e12)).join()}`;
      let op = shared.get(key);
      if (!op) {
        try { op = solidOperator(X, m.materials[s.mat]); } catch (e) { if (e instanceof SolidShapeError) throw new ModelError(e.message); throw e; }
        // Every distinct set is about 20 kB; beyond this number only the stiffness is kept and the rest is made again when it is needed.
        if (shared.size < 3000) shared.set(key, op);
      }
      this.solidOps.push(shared.has(key) ? op : null);
      const T = this.solidAxes(s.n);
      this.B.push([]); this.kl.push(op.K); this.Ke.push(T ? congruence(op.K, T) : op.K); this.elNodes.push(s.n);
    }
  }
  solidOp(i: number): SolidOp { const s = this.model.solids![i]; return this.solidOps[i] ?? (this.lean ? new Tet10(solidX(this.model, s), this.model.materials[s.mat]) : solidOperator(solidX(this.model, s), this.model.materials[s.mat])); }
  /** A large mesh of 10-node tetrahedra keeps no element matrices: they are made when they are read. */
  private lean = false;
  private leanSolids(): void {
    const at = (e: number): Mat => { const T = this.solidAxes(this.elNodes[e]), K = this.solidOp(e - this.n3).K; return T ? congruence(K, T) : K; }, Ke = [...this.Ke], total = this.n3 + this.nv;
    try { lame(this.model.materials[this.model.solids![0].mat]); for (const i of new Set(this.model.solids!.map(s => s.mat))) lame(this.model.materials[i]); } catch (e) { if (e instanceof SolidShapeError) throw new ModelError(e.message); throw e; }
    for (const s of this.model.solids!) { this.B.push([]); this.elNodes.push(s.n); }
    const list = (own: Mat[]): Mat[] => new Proxy(own, { get: (a, k) => { if (k === 'length') return total; const e = typeof k === 'string' ? Number(k) : NaN; return Number.isInteger(e) && e >= this.n3 ? at(e) : Reflect.get(a, k); }, has: (a, k) => (typeof k === 'string' && Number(k) >= 0 && Number(k) < total) || Reflect.has(a, k) });
    (this as { Ke: Mat[] }).Ke = list(Ke); (this as { kl: Mat[] }).kl = list([...this.kl]);
  }
  /** Turns translations in the axes of rotated supports into global ones (null when no node of the element has them). */
  private solidAxes(nodes: number[]): Mat | null {
    if (!nodes.some(n => this.nodeAxes.has(n))) return null;
    const T = zeros(3 * nodes.length);
    nodes.forEach((n, a) => { const Q = this.nodeAxes.get(n) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) T[3 * a + i][3 * a + j] = Q[3 * j + i]; });
    return T;
  }
  /** Global translations of the nodes of a solid from a vector in solver axes. */
  private solidDisp(i: number, uS: Float64Array): number[] {
    const n = this.model.solids![i].n, u = n.flatMap(k => [uS[6 * k], uS[6 * k + 1], uS[6 * k + 2]]), T = this.solidAxes(n);
    return T ? matVec(T, u) : u;
  }
  private freeStrain(i: number, loads?: CaseLoads): number { return loads?.sT ? loads.sT[i] * this.model.materials[this.model.solids![i].mat].alpha : 0; }
  private dofLists: number[][] = [];
  /** Solver DOFs of an element (the list is kept: do not change it). */
  elementDofs(e: number): number[] { const nd = e < this.n3 ? 6 : 3; return this.dofLists[e] ??= this.elNodes[e].flatMap(n => Array.from({ length: nd }, (_, d) => 6 * n + d)); }
  elementEqs(e: number): Int32Array { return Int32Array.from(this.elementDofs(e), i => this.eq[i]); }
  /** Equations that a set of DOFs contributes to, and the coefficients of each DOF on them (constraints folded in). */
  reducedEqs(dofs: number[]): { eqs: Int32Array; T: { k: number; c: number }[][] | null } {
    if (!this.terms.size || !dofs.some(i => this.terms.has(i))) return { eqs: Int32Array.from(dofs, i => this.eq[i]), T: null };
    const eqs: number[] = [], at = new Map<number, number>();
    const pos = (q: number) => { let k = at.get(q); if (k === undefined) { k = eqs.length; eqs.push(q); at.set(q, k); } return k; };
    const T = dofs.map(i => (this.terms.get(i) ?? [{ d: i, c: 1 }]).filter(t => this.eq[t.d] >= 0).map(t => ({ k: pos(this.eq[t.d]), c: t.c })));
    return { eqs: Int32Array.from(eqs), T };
  }
  /** Add an element matrix given on solver DOFs to a global matrix, through the constraints. */
  addTo(K: SymCSC, dofs: number[], M: Mat): void {
    const { eqs, T } = this.reducedEqs(dofs), n = eqs.length;
    if (T) {
      const R = zeros(n);
      for (let i = 0; i < dofs.length; i++) for (const a of T[i]) for (let j = 0; j < dofs.length; j++) { const m = M[i][j]; if (m !== 0) for (const b of T[j]) R[a.k][b.k] += a.c * m * b.c; }
      M = R;
    }
    for (let a = 0; a < n; a++) { const ia = eqs[a]; if (ia < 0) continue; const row = M[a]; for (let b = a; b < n; b++) { const ib = eqs[b]; if (ib >= 0 && row[b] !== 0) K.add(ia, ib, row[b]); } }
  }
  /** Force vector on all solver DOFs -> right-hand side on the equations (T^T f). */
  gather(f: ArrayLike<number>): Float64Array {
    const b = new Float64Array(this.neq);
    for (let i = 0; i < f.length; i++) if (this.eq[i] >= 0) b[this.eq[i]] = f[i];
    for (const [i, ts] of this.terms) if (f[i] !== 0) for (const t of ts) if (this.eq[t.d] >= 0) b[this.eq[t.d]] += t.c * f[i];
    return b;
  }
  /** Vector between global axes and solver axes at rotated nodes (in place). */
  toSolverAxes(f: Float64Array): void { for (const [n, Q] of this.nodeAxes) for (const o of [6 * n, 6 * n + 3]) { const a = f[o], b = f[o + 1], c = f[o + 2]; for (let i = 0; i < 3; i++) f[o + i] = Q[3 * i] * a + Q[3 * i + 1] * b + Q[3 * i + 2] * c; } }
  toGlobalAxes(f: Float64Array): void { for (const [n, Q] of this.nodeAxes) for (const o of [6 * n, 6 * n + 3]) { const a = f[o], b = f[o + 1], c = f[o + 2]; for (let i = 0; i < 3; i++) f[o + i] = Q[i] * a + Q[3 + i] * b + Q[6 + i] * c; } }

  /** Assemble sum of element matrices in solver DOFs; `get` may return null to skip an element. */
  assemble(get: (e: number) => Mat | null): SymCSC {
    const K = this.pattern.like();
    // The first assembly looks every entry up; from the second on the places are remembered (elements with constrained DOFs excepted).
    const places = this.places ??= (this.assembled ? this.findPlaces() : null);
    this.assembled = true;
    for (let e = 0; e < this.elNodes.length; e++) {
      const M = get(e);
      if (!M) continue;
      const at = places?.[e];
      if (!at) { this.addTo(K, this.elementDofs(e), M); continue; }
      const val = K.val, n = M.length;
      for (let a = 0, q = 0; a < n; a++) { const row = M[a]; for (let b = a; b < n; b++, q++) { const p = at[q]; if (p >= 0 && row[b] !== 0) val[p] += row[b]; } }
    }
    return K;
  }
  /**
   * True for a member, shell or link with all its nodes on one rigid floor. A plane motion of the floor does not strain it, so its
   * terms in ux, uy and rz add up to zero. They are left out of K: the rounding error of the sum would otherwise act like a small
   * stiffness and hide a floor that nothing holds in its plane.
   */
  private withinFloor(e: number): boolean {
    if (!this.floorOf.size || (e >= this.nb + this.ns && e < this.nb + this.ns + (this.model.springs ?? []).length)) return false;
    const f = this.floorOf.get(this.elNodes[e][0]);
    return f !== undefined && this.elNodes[e].every(n => this.floorOf.get(n) === f);
  }
  private assembled = false;
  private places: (Int32Array | null)[] | null = null;
  /** For every element, the places in the values of the global matrix of its upper triangle by rows (−1 where an equation is missing). */
  private findPlaces(): (Int32Array | null)[] {
    const { colPtr, rowIdx } = this.pattern;
    return this.elNodes.map((_, e) => {
      const dofs = this.elementDofs(e), n = dofs.length;
      if (this.terms.size && dofs.some(i => this.terms.has(i))) return null;
      const out = new Int32Array(n * (n + 1) / 2);
      for (let a = 0, q = 0; a < n; a++) for (let b = a; b < n; b++, q++) {
        let i = this.eq[dofs[a]], j = this.eq[dofs[b]];
        if (i < 0 || j < 0) { out[q] = -1; continue; }
        if (i > j) { const t = i; i = j; j = t; }
        let lo = colPtr[j], hi = colPtr[j + 1] - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (rowIdx[mid] < i) lo = mid + 1; else hi = mid; }
        if (rowIdx[lo] !== i) return null;                        // not in the pattern: addTo says so
        out[q] = lo;
      }
      return out;
    });
  }
  /** Element matrices that are only read before the next one is made. */
  private readonly tmpA = zeros(12); private readonly tmpB = zeros(12);
  /** Elastic stiffness with supports springs; `scale` reduces the stiffness of slack unilateral members. */
  assembleK(scale?: Float64Array): SymCSC {
    const K = this.assemble(e => {
      const Ke = this.withinFloor(e) ? this.Ke[e].map((r, i) => r.map((x, j) => (isPlane(i) || isPlane(j) ? 0 : x))) : this.Ke[e];
      if (scale && e < this.nb && scale[e] !== 1) return Ke.map(r => r.map(x => x * scale[e]));
      return Ke;
    });
    for (let i = 0; i < this.spring.length; i++) if (this.spring[i] > 0) {
      if (this.eq[i] >= 0) K.add(this.eq[i], this.eq[i], this.spring[i]);
      else if (this.fixed[i] === 3) this.addTo(K, [i], [[this.spring[i]]]);
    }
    return K;
  }
  /** Geometric stiffness of a solid in solver DOFs from the stresses of a given state (null when it is free of stress). */
  private solidKg(i: number, at: { uS: Float64Array; loads: CaseLoads }): Mat | null {
    const s = this.model.solids![i], gp = solidGaussStress(this.solidOp(i), this.solidDisp(i, at.uS), this.freeStrain(i, at.loads));
    if (gp.every(x => x === 0)) return null;
    const K = solidGeometric(solidX(this.model, s), gp), T = this.solidAxes(s.n);
    return T ? congruence(K, T) : K;
  }
  /** Geometric stiffness for given member axial forces (tension positive), shell membrane forces, and the stresses of the solids at a state (displacements in solver axes and loads). */
  assembleKg(axial: ArrayLike<number>, shellN?: ArrayLike<number>, solids?: { uS: Float64Array; loads: CaseLoads }): SymCSC {
    return this.assemble(e => this.elementKg(e, axial, shellN, solids));
  }
  /** Geometric stiffness of one element in solver DOFs (null when it is free of stress). It is made in place: use it before the next one. */
  elementKg(e: number, axial: ArrayLike<number>, shellN?: ArrayLike<number>, solids?: { uS: Float64Array; loads: CaseLoads }): Mat | null {
    if (e >= this.n3) return solids ? this.solidKg(e - this.n3, solids) : null;
    if (e < this.nb) {
      if (axial[e] === 0) return null;
      const kin = this.kin[e];
      return congruence(localGeometric(axial[e], kin.L, kin.axialOnly, this.tmpA), this.B[e], this.tmpB);
    }
    if (!shellN || e >= this.nb + this.ns) return null;
    const s = e - this.nb, Nm = [shellN[8 * s], shellN[8 * s + 1], shellN[8 * s + 2]];
    if (Nm[0] === 0 && Nm[1] === 0 && Nm[2] === 0) return null;
    return this.rotateShellGlobal(shellGeometric(this.sgeom[s], Nm), this.model.shells[s].n);
  }
  /** Add the geometric stiffness of the rigid floors (`floorK` of a case result) to a stiffness matrix. */
  addFloorK(K: SymCSC, floorK: number[] | undefined): SymCSC {
    floorK?.forEach((k, i) => { if (k !== 0) this.addTo(K, [6 * this.diaphragms[i].def.master + 5], [[k]]); });
    return K;
  }
  /** Mass matrix of one element in solver DOFs (null for springs, links and when the own mass is left out). */
  private elementMass(e: number, consistent: boolean): Mat | null {
    if (this.model.massSource?.self === false) return null;
    if (e < this.nb) {
      const b = this.model.beams[e], kin = this.kin[e];
      return congruence(localMass(this.model.materials[b.mat], this.model.sections[b.sec], kin.L, consistent, kin.axialOnly), this.B[e]);
    }
    if (e >= this.n3) { const s = this.model.solids![e - this.n3], Ms = solidMass(this.solidOp(e - this.n3), this.model.materials[s.mat].rho, consistent), T = this.solidAxes(s.n); return T ? congruence(Ms, T) : Ms; }
    if (e >= this.nb + this.ns) return null;       // springs have no mass
    const s = this.model.shells[e - this.nb];
    return this.rotateShellGlobal(shellMass(this.sgeom[e - this.nb], this.model.materials[s.mat], s.t, consistent), s.n);
  }
  /**
   * Inertia forces on every node (solver axes, before the constraints) when all nodes move with a unit acceleration in global
   * direction d, or with `free` only the nodes that no support holds in it. The first includes the mass that a consistent
   * mass matrix puts between the free and the supported nodes.
   */
  unitInertia(d: number, consistent: boolean, free = false): Float64Array {
    const nd = 6 * this.nn, r = new Float64Array(nd), f = new Float64Array(nd);
    for (let i = d; i < nd; i += 6) r[i] = 1;
    this.toSolverAxes(r);
    if (free) for (let i = 0; i < nd; i++) if (this.fixed[i] === 1) r[i] = 0;
    for (let e = 0; e < this.n3 + this.nv; e++) {
      const Me = this.elementMass(e, consistent); if (!Me) continue;
      const dofs = this.elementDofs(e), y = matVec(Me, dofs.map(i => r[i]));
      for (let i = 0; i < dofs.length; i++) f[dofs[i]] += y[i];
    }
    const lump = (n: number, m: number) => { for (let j = 0; j < 3; j++) f[6 * n + j] += m * r[6 * n + j]; };
    for (const pm of this.model.masses ?? []) lump(pm.node, pm.m);
    this.loadMasses().forEach((m, n) => lump(n, m));
    if (this.model.massSource?.shift?.some(x => x !== 0)) for (const s of floorMassShift(this.model)) s.dofs.forEach((p, i) => { if (d < 2) f[p] += s.dM[i][d]; });
    return f;
  }
  assembleM(consistent: boolean): SymCSC {
    const M = this.assemble(e => this.elementMass(e, consistent));
    // Point masses: m on the three translations; rotational inertia about global axes (turned into support axes where needed).
    for (const pm of this.model.masses ?? []) {
      const Q = this.nodeAxes.get(pm.node), J = [pm.I[0], 0, 0, 0, pm.I[1], 0, 0, 0, pm.I[2]];
      const Jl = Q ? [0, 1, 2].flatMap(i => [0, 1, 2].map(j => { let s = 0; for (let k = 0; k < 3; k++) s += Q[3 * i + k] * J[3 * k + k] * Q[3 * j + k]; return s; })) : J;
      const P = zeros(6);
      for (let i = 0; i < 3; i++) { P[i][i] = pm.m; for (let j = 0; j < 3; j++) P[3 + i][3 + j] = Jl[3 * i + j]; }
      this.addTo(M, [0, 1, 2, 3, 4, 5].map(d => 6 * pm.node + d), P);
    }
    // Mass source: masses from the vertical loads of the chosen cases, on the three translations of each node.
    this.loadMasses().forEach((m, n) => { if (m > 0) this.addTo(M, [6 * n, 6 * n + 1, 6 * n + 2], [[m, 0, 0], [0, m, 0], [0, 0, m]]); });
    // Accidental torsion: the masses of each rigid floor moved sideways as one body.
    if (this.model.massSource?.shift?.some(x => x !== 0)) for (const s of floorMassShift(this.model)) this.addTo(M, s.dofs, s.dM);
    return M;
  }
  /** Nodal masses of the mass source: net downward load of the factored cases over g (0 where the net load is upward). */
  loadMasses(): Float64Array {
    const out = new Float64Array(this.nn), src = this.model.massSource;
    if (!src || !src.factors.some(f => f !== 0)) return out;
    const F = this.combine(this.buildLoads(false, false, false), src.factors).F;      // the restraint forces of a temperature change are not weight
    this.toGlobalAxes(F);
    let up = 0;
    for (let n = 0; n < this.nn; n++) { const m = -F[6 * n + 2] / this.model.g; if (m > 0) out[n] = m; else if (m < 0) up -= m; }
    if (up > 1e-9) { const note = 'Some nodes have a net upward load in the mass source; their mass from loads was set to zero.'; if (!this.messages.includes(note)) this.messages.push(note); }
    return out;
  }
  /** Shell matrices that are produced directly in global axes still need the support-axes rotation. */
  private rotateShellGlobal(K: Mat, nodes: number[]): Mat {
    if (!nodes.some(n => this.nodeAxes.has(n))) return K;
    const I = zeros(K.length); for (let i = 0; i < K.length; i++) I[i][i] = 1;
    return congruence(K, this.foldAxes(I, nodes));
  }

  /** Member distributed load in local axes for one load record. */
  private localLineLoad(e: number, w1g: number[], w2g: number[], sys: string): [number[], number[]] {
    const R = this.kin[e].R;
    if (sys === 'local') return [w1g, w2g];
    let f = 1;
    if (sys === 'projected') {
      // Load given per unit length measured perpendicular to its own direction (e.g. snow on plan).
      const d = v(w1g[0] + w2g[0], w1g[1] + w2g[1], w1g[2] + w2g[2]), l = len(d);
      if (l > 0) { const c = (R[0] * d.x + R[1] * d.y + R[2] * d.z) / l; f = Math.sqrt(Math.max(0, 1 - c * c)); }
    }
    const rot = (w: number[]) => [0, 1, 2].map(i => f * (R[3 * i] * w[0] + R[3 * i + 1] * w[1] + R[3 * i + 2] * w[2]));
    return [rot(w1g), rot(w2g)];
  }

  /**
   * Load vector (solver axes) and member load records for each load case. With `strict` off, loads that nothing can carry are not an
   * error (used where only the size of the loads matters); with `withTemperature` off, temperature changes are left out.
   */
  buildLoads(includePretension: boolean, strict = true, withTemperature = true): CaseLoads[] {
    const m = this.model, ndof = 6 * this.nn;
    const out: CaseLoads[] = m.cases.map(() => ({ F: new Float64Array(ndof), feq: new Float64Array(12 * this.nb), w: new Float64Array(6 * this.nb) }));
    const nodal = m.cases.map(() => new Float64Array(ndof));     // loads given in global axes
    const addLine = (c: CaseLoads, e: number, w1: number[], w2: number[]) => {
      const kin = this.kin[e], f = lineLoadVector(w1, w2, kin.L, kin.phiY, kin.phiZ, kin.axialOnly, kin.pr);
      for (let i = 0; i < 12; i++) c.feq[12 * e + i] += f[i];
      for (let i = 0; i < 3; i++) { c.w[6 * e + i] += w1[i]; c.w[6 * e + 3 + i] += w2[i]; }
    };
    for (const l of m.loads) {
      const c = out[l.lc];
      switch (l.t) {
        case 'node': for (let d = 0; d < 6; d++) nodal[l.lc][6 * l.node + d] += l.f[d]; break;
        case 'line': { const [a, b] = this.localLineLoad(l.el, l.w1, l.w2, l.sys); addLine(c, l.el, a, b); break; }
        case 'gravity': {
          m.beams.forEach((b, e) => {
            const q = m.materials[b.mat].rho * m.sections[b.sec].A * m.g, wg = l.dir.map(x => x * q);
            const [a, bb] = this.localLineLoad(e, wg, wg, 'global'); addLine(c, e, a, bb);
          });
          m.shells.forEach((s, i) => {
            const q = m.materials[s.mat].rho * s.t * m.g, areas = shellNodalAreas(this.sgeom[i]);
            s.n.forEach((n, a) => { for (let d = 0; d < 3; d++) nodal[l.lc][6 * n + d] += q * areas[a] * l.dir[d]; });
          });
          (m.solids ?? []).forEach((s, i) => {
            const q = m.materials[s.mat].rho * m.g, op = this.solidOp(i);
            s.n.forEach((n, a) => { for (let d = 0; d < 3; d++) nodal[l.lc][6 * n + d] += q * op.body[a] * l.dir[d]; });
          });
          break;
        }
        case 'temp': {
          if (!withTemperature) break;
          const b = m.beams[l.el], mat = m.materials[b.mat], sec = m.sections[b.sec], o = 12 * l.el;
          const fa = mat.E * sec.A * mat.alpha * l.dT;
          c.feq[o] -= fa; c.feq[o + 6] += fa;
          if (!this.kin[l.el].axialOnly) {
            // Free thermal curvature: hotter +z fiber bows the member towards +z (w'' = -alpha*gz).
            const p = sec.Iyz ?? 0, my = mat.E * (sec.Iy * l.gz + p * l.gy) * mat.alpha, mz = mat.E * (sec.Iz * l.gy + p * l.gz) * mat.alpha;
            c.feq[o + 4] -= my; c.feq[o + 10] += my; c.feq[o + 5] += mz; c.feq[o + 11] -= mz;
          }
          break;
        }
        case 'solidTemp': {
          const s = m.solids![l.el], f = m.materials[s.mat].alpha * l.dT, op = this.solidOp(l.el);
          s.n.forEach((n, a) => { for (let d = 0; d < 3; d++) nodal[l.lc][6 * n + d] += op.thermal[3 * a + d] * f; });
          (c.sT ??= new Float64Array(this.nv))[l.el] += l.dT;
          break;
        }
        case 'face': {
          const nodes = solidFaces(m.solids![l.el].n)[l.face], fv = faceVectors(nodes.map(i => [m.nodes[3 * i], m.nodes[3 * i + 1], m.nodes[3 * i + 2]]));
          const dl = l.dir ? Math.hypot(...l.dir) || 1 : 1;
          nodes.forEach((n, a) => {
            const A = l.projected && l.dir ? Math.abs(fv.vec[a][0] * l.dir[0] + fv.vec[a][1] * l.dir[1] + fv.vec[a][2] * l.dir[2]) / dl : fv.area[a];
            for (let d = 0; d < 3; d++) nodal[l.lc][6 * n + d] += l.dir ? l.p * A * l.dir[d] / dl : -l.p * fv.vec[a][d];
          });
          break;
        }
        case 'pressure': {
          const g = this.sgeom[l.el], s = m.shells[l.el], areas = shellNodalAreas(g), nrm = [g.R[6], g.R[7], g.R[8]];
          let dir = nrm, f = 1;
          if (l.dir) {
            const dl = Math.hypot(l.dir[0], l.dir[1], l.dir[2]) || 1;
            dir = l.dir.map(x => x / dl);
            if (l.projected) f = Math.abs(dir[0] * nrm[0] + dir[1] * nrm[1] + dir[2] * nrm[2]);
          }
          s.n.forEach((n, a) => { for (let d = 0; d < 3; d++) nodal[l.lc][6 * n + d] += l.p * f * areas[a] * dir[d]; });
          break;
        }
      }
    }
    out.forEach((c, lc) => {
      if (includePretension) m.beams.forEach((_b, e) => { const pre = this.effPre(e); if (pre !== 0) { c.feq[12 * e] += pre; c.feq[12 * e + 6] -= pre; } });
      this.toSolverAxes(nodal[lc]);
      c.F.set(nodal[lc]);
      for (let e = 0; e < this.nb; e++) {
        const f = tMatVec(this.B[e], c.feq.subarray(12 * e, 12 * e + 12)), dofs = this.elementDofs(e);
        for (let i = 0; i < 12; i++) c.F[dofs[i]] += f[i];
      }
      // A load on a direction that no element stiffens cannot be carried: report it instead of dropping it silently.
      let maxF = 0; for (let i = 0; i < ndof; i++) maxF = Math.max(maxF, Math.abs(c.F[i]));
      if (strict) for (let i = 0; i < ndof; i++) if (Math.abs(c.F[i]) > 1e-9 * maxF && (this.fixed[i] === 2 || this.terms.get(i)?.some(t => this.fixed[t.d] === 2))) {
        const n = Math.floor(i / 6), p = nodeXYZ(m, n);
        throw new ModelError(`Load case "${m.cases[lc]}" loads node ${n} at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}) in ${DOF_NAMES[i % 6]}, but no element provides stiffness in that direction. For example, a truss node cannot take a moment, and a planar truss cannot take out-of-plane load.`);
      }
    });
    return out;
  }
  /**
   * Pretension used by the linear analyses: the explicit value plus the force
   * EA*(1/l0 - 1) implied by an unstressed length of l0 times the drawn length.
   */
  effPre(e: number): number {
    const b = this.model.beams[e];
    if (b.l0 === 1 || !(b.l0 > 0)) return b.pre;
    return b.pre + this.model.materials[b.mat].E * this.model.sections[b.sec].A * (1 / b.l0 - 1);
  }
  combine(loads: CaseLoads[], factors: number[]): CaseLoads {
    const c: CaseLoads = { F: new Float64Array(loads[0].F.length), feq: new Float64Array(loads[0].feq.length), w: new Float64Array(loads[0].w.length) };
    factors.forEach((f, i) => { if (f === 0) return; for (const key of ['F', 'feq', 'w'] as const) { const src = loads[i][key], dst = c[key]; for (let j = 0; j < src.length; j++) dst[j] += f * src[j]; } });
    factors.forEach((f, i) => { const t = loads[i]?.sT; if (f !== 0 && t) { const d = (c.sT ??= new Float64Array(t.length)); for (let j = 0; j < t.length; j++) d[j] += f * t[j]; } });
    return c;
  }

  /** Right-hand side on free DOFs, including the effect of prescribed support displacements. */
  rhs(F: Float64Array, extra?: (e: number) => Mat): Float64Array {
    let any = false; for (let i = 0; i < this.presc.length; i++) if (this.presc[i] !== 0) { any = true; break; }
    if (!any) return this.gather(F);
    const g = Float64Array.from(F);
    for (let e = 0; e < this.elNodes.length; e++) {
      const dofs = this.elementDofs(e), K = extra ? extra(e) : this.Ke[e];
      for (let j = 0; j < dofs.length; j++) { const up = this.presc[dofs[j]]; if (up === 0 || this.fixed[dofs[j]] !== 1) continue; for (let i = 0; i < dofs.length; i++) if (this.fixed[dofs[i]] !== 1) g[dofs[i]] -= K[i][j] * up; }
    }
    return this.gather(g);
  }
  /** Full solver-axes displacement vector from the free-DOF solution. */
  expand(x: Float64Array): Float64Array {
    const u = new Float64Array(6 * this.nn);
    for (let i = 0; i < u.length; i++) u[i] = this.eq[i] >= 0 ? x[this.eq[i]] : (this.fixed[i] === 1 ? this.presc[i] : 0);
    for (const [i, ts] of this.terms) { let s = 0; for (const t of ts) if (this.eq[t.d] >= 0) s += t.c * x[this.eq[t.d]]; u[i] = s; }
    return u;
  }

  factor(K: SymCSC, what = 'The structure'): Factor {
    const t0 = now();
    const f = this.factorRaw(K, { regularize: true });
    this.stats.tFactor += now() - t0;
    if (f.zeroPivots.length) throw new ModelError(this.mechanismMessage(f.zeroPivots, what));
    return f;
  }
  /** Factorize without the mechanism check (for tangent and shifted matrices); records the kernel used. */
  factorRaw(K: SymCSC, opt: { regularize?: boolean; tol?: number } = {}): Factor {
    solverKernel.fallbackNote = '';
    return this.keep(factorize(K, { cancelled: this.cancelled, ...opt }));
  }
  /** `factor` and `factorRaw` for analyses written as steps (parallel.ts): a large matrix may be factored on several cores. Use with yield*. */
  *factorP(K: SymCSC, what = 'The structure'): Steps<Factor> {
    const t0 = now(), f = wantsIterative(this) ? this.keep(iterativeFactor(this, K, { cancelled: this.cancelled })) : yield* this.factorRawP(K, { regularize: true });
    this.stats.tFactor += now() - t0;
    if (f.zeroPivots.length) throw new ModelError(this.mechanismMessage(f.zeroPivots, what));
    return f;
  }
  *factorRawP(K: SymCSC, opt: { regularize?: boolean; tol?: number } = {}): Steps<Factor> {
    solverKernel.fallbackNote = '';
    return this.keep(yield* factorStep(K, { cancelled: this.cancelled, ...opt }));
  }
  private keep(f: Factor): Factor {
    this.stats.nnzL = f.nnzL; this.stats.kernel = f.kernel ?? '';
    this.live.push(f);
    if (solverKernel.fallbackNote && !this.notes.includes(solverKernel.fallbackNote)) this.notes.push(solverKernel.fallbackNote);
    return f;
  }
  mechanismMessage(pivots: number[], what: string): string {
    const dofOfEq = new Int32Array(this.neq);
    for (let i = 0; i < this.eq.length; i++) if (this.eq[i] >= 0) dofOfEq[this.eq[i]] = i;
    const items = pivots.slice(0, 4).map(q => {
      const dof = dofOfEq[q], n = Math.floor(dof / 6), p = nodeXYZ(this.model, n);
      return `node ${n} at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)}): ${DOF_NAMES[dof % 6]}`;
    });
    return `${what} is not stable (it is a mechanism or is not supported well enough). Unrestrained motion found at ${items.join('; ')}${pivots.length > 4 ? `; and ${pivots.length - 4} more` : ''}. Check the supports, end releases, and that truss-type members form a stable arrangement.`;
  }

  /**
   * Recover element forces, reactions and the equilibrium check for a solved
   * displacement vector (solver axes). `kgLocal` adds the geometric stiffness
   * to the member end forces in second-order analyses; `shellN` and `solids` give the state for that of
   * the shells and solids, whose part goes into the reactions.
   */
  recover(name: string, uS: Float64Array, loads: CaseLoads, opt: { scale?: Float64Array; axial?: ArrayLike<number>; shellN?: ArrayLike<number>; solids?: { uS: Float64Array; loads: CaseLoads }; iterations?: number; nl?: (e: number) => ElementState | null } = {}): CaseResult {
    const m = this.model, ndof = 6 * this.nn;
    const beamQ = new Float64Array(12 * this.nb), beamD = new Float64Array(12 * this.nb), shellS = new Float64Array(8 * this.ns);
    const r = new Float64Array(ndof);        // internal minus external, solver axes
    let kd = 0;                              // largest stiffness x displacement: forces far below it are rounding error
    const de12 = new Array<number>(12).fill(0.5), feq = new Array<number>(12).fill(0.5);          // filled again for every element
    for (let e = 0; e < this.nb; e++) {
      const kin = this.kin[e], dofs = this.elementDofs(e), de = de12;
      for (let i = 0; i < 12; i++) { de[i] = uS[dofs[i]]; feq[i] = loads.feq[12 * e + i]; }
      const dl = localDisplacements(kin, de, feq, this.B[e]);        // B with the axes of rotated supports folded in, like `de`
      let q = endForces(kin, dl, feq);
      const sc = opt.scale ? opt.scale[e] : 1;
      if (sc !== 1) q = q.map((x, i) => (x + feq[i]) * sc - feq[i]);
      if (opt.axial && opt.axial[e] !== 0) {
        const kg = matVec(localGeometric(opt.axial[e], kin.L, kin.axialOnly, this.tmpA), dl);
        for (let i = 0; i < 12; i++) q[i] += kg[i];
      }
      const own = opt.nl?.(e);
      if (own) q = own.q;
      for (let i = 0; i < 12; i++) { beamQ[12 * e + i] = q[i]; beamD[12 * e + i] = dl[i]; }
      for (const i of [0, 1, 2, 6, 7, 8]) kd = Math.max(kd, Math.abs(kin.k[i][i] * dl[i]));
      // Element contribution to nodal equilibrium: B^T q for unreleased DOFs (released ones carry q = 0 by construction).
      const f = own ? own.f : tMatVec(this.B[e], q);
      for (let i = 0; i < 12; i++) r[dofs[i]] += f[i];
    }
    for (let s = 0; s < this.ns; s++) {
      const e = this.nb + s, dofs = this.elementDofs(e), de = dofs.map(i => uS[i]), sh = m.shells[s];
      const dl = matVec(this.B[e], de), f = tMatVec(this.B[e], matVec(this.kl[e], dl));
      const Nm = opt.shellN ? [0, 1, 2].map(i => opt.shellN![8 * s + i]) : null;
      if (Nm?.some(x => x !== 0)) matVec(this.rotateShellGlobal(shellGeometric(this.sgeom[s], Nm), sh.n), de).forEach((x, i) => { f[i] += x; });
      for (let i = 0; i < dofs.length; i++) r[dofs[i]] += f[i];
      const st = shellStress(this.sgeom[s], m.materials[sh.mat], sh.t, dl);
      shellS.set([...st.N, ...st.M, ...st.Q], 8 * s);
    }
    const springF = new Float64Array(6 * this.nk);
    for (let k = 0; k < this.nk; k++) {
      const e = this.nb + this.ns + k, dofs = this.elementDofs(e), de = dofs.map(i => uS[i]);
      const own = opt.nl?.(e), dl = matVec(this.B[e], de), q = own ? own.q : matVec(this.kl[e], dl), f = own ? own.f : tMatVec(this.B[e], q);
      for (let i = 0; i < 12; i++) r[dofs[i]] += f[i];
      for (let d = 0; d < 6; d++) springF[6 * k + d] = q[6 + d];       // force on end b = stiffness x (b - a)
    }
    const slots = this.nv ? solidSlots(m) : null, solidS = new Float64Array(6 * this.nv), solidN = new Float64Array(6 * (slots?.count ?? 0));
    if (slots) {
      const count = new Uint16Array(slots.count);
      m.solids!.forEach((s, i) => {
        const e = this.n3 + i, dofs = this.elementDofs(e), de = dofs.map(k => uS[k]), f = matVec(this.Ke[e], de), kg = opt.solids ? this.solidKg(i, opt.solids) : null;
        if (kg) matVec(kg, de).forEach((x, k) => { f[k] += x; });
        for (let k = 0; k < dofs.length; k++) r[dofs[k]] += f[k];
        const st = solidNodeStress(s.n.length, solidGaussStress(this.solidOp(i), this.solidDisp(i, uS), this.freeStrain(i, loads)));
        solidS.set(st.mean, 6 * i);
        slots.el[i].forEach((q, a) => { count[q]++; for (let c = 0; c < 6; c++) solidN[6 * q + c] += st.nodes[6 * a + c]; });
      });
      for (let q = 0; q < slots.count; q++) for (let c = 0; c < 6; c++) solidN[6 * q + c] /= count[q];
    }
    // External loads applied directly at nodes = F minus the member-load part already inside q.
    const direct = Float64Array.from(loads.F);
    for (let e = 0; e < this.nb; e++) {
      let any = false; for (let i = 0; i < 12; i++) { feq[i] = loads.feq[12 * e + i]; if (feq[i] !== 0) any = true; }
      if (!any) continue;
      const f = tMatVec(this.B[e], feq), dofs = this.elementDofs(e);
      for (let i = 0; i < 12; i++) direct[dofs[i]] -= f[i];
    }
    for (let i = 0; i < ndof; i++) r[i] -= direct[i];
    const reactions = new Float64Array(ndof);
    let maxRes = 0, maxF = 0;
    for (let i = 0; i < ndof; i++) {
      maxF = Math.max(maxF, Math.abs(loads.F[i]));
      if (this.fixed[i] === 1) reactions[i] = r[i];
      else if (this.spring[i] > 0) reactions[i] = -this.spring[i] * uS[i];
      else if (this.fixed[i] !== 3) { if (!this.terms.size) maxRes = Math.max(maxRes, Math.abs(r[i])); }
    }
    let floorK: number[] | undefined;
    if (this.terms.size) {
      // Forces in the plane of a rigid floor: supports on it take their share, the rest must balance on the reduced equations.
      const rest = Float64Array.from(r);
      for (let i = 0; i < ndof; i++) if (this.spring[i] > 0) rest[i] += this.spring[i] * uS[i];
      for (const dg of this.diaphragms) for (const h of heldReactions(dg, rest)) { reactions[h.dof] = h.value; rest[h.dof] -= h.value; }
      // A support on a node that others follow also takes what reaches it from them.
      for (const c of m.couplings ?? []) for (const [i, l] of c.terms) for (const [d, k] of l) if (this.fixed[d] === 1) reactions[d] += k * rest[i];
      for (const x of this.gather(rest)) maxRes = Math.max(maxRes, Math.abs(x));
      floorK = this.diaphragms.map(dg => floorStiffness(dg, rest));
    }
    if (opt.axial) maxRes = 0;     // the nodal residual of a second-order solution is checked by its own iteration
    const u = Float64Array.from(uS), F = Float64Array.from(loads.F);
    this.toGlobalAxes(u); this.toGlobalAxes(reactions); this.toGlobalAxes(F);
    const applied = [0, 0, 0], react = [0, 0, 0];
    for (let n = 0; n < this.nn; n++) for (let d = 0; d < 3; d++) { applied[d] += F[6 * n + d]; react[d] += reactions[6 * n + d]; }
    const error = Math.hypot(applied[0] + react[0], applied[1] + react[1], applied[2] + react[2]);
    // Relative to the largest single reaction too: imposed displacements can give large reactions with a zero sum. Forces far below stiffness × displacement are rounding error.
    for (let i = 0; i < ndof; i++) if (i % 6 < 3) maxF = Math.max(maxF, Math.abs(reactions[i]));
    const ref = Math.max(Math.hypot(...applied), Math.hypot(...react), maxF, 1e-9 * kd, 1e-300);
    let active: Uint8Array | null = null;
    if (opt.scale) { active = new Uint8Array(this.nb).fill(1); for (const e of this.unilateral) active[e] = opt.scale[e] === 1 ? 1 : 0; }
    return { name, u, reactions, beamQ, beamD, beamW: Float64Array.from(loads.w), shellS, springF, ...(floorK ? { floorK } : {}), ...(slots ? { solidS, solidN } : {}), equilibrium: { applied, reactions: react, error, relError: error / ref, maxResidual: maxRes }, active, iterations: opt.iterations ?? 1 };
  }

  finish(kind: FEResult['kind'], cases: CaseResult[], modes: ModeResult[], t0: number, extra = ''): FEResult {
    for (const f of this.live) { const note = (f as { note?: () => string }).note?.(); if (note) this.notes.push(note); f.dispose?.(); }
    this.live = [];
    this.stats.tTotal = now() - t0; this.stats.cores = coreUse.most;
    if (coreUse.note && !this.notes.includes(coreUse.note)) this.notes.push(coreUse.note);
    for (const q of [...cases, ...modes]) { const bad = badResult(q, ['fine']); if (bad) throw new ModelError(bad); }
    const worst = cases.reduce((mx, c) => Math.max(mx, c.equilibrium.relError), 0);
    return {
      k: 'result', kind, model: this.model, cases, modes, stats: { ...this.stats }, messages: [...this.model.warnings, ...this.messages], notes: [...this.notes],
      summary: `${kind} result: ${cases.length} case${cases.length === 1 ? '' : 's'}${modes.length ? `, ${modes.length} modes` : ''}, ${this.neq} equations${cases.length ? `, equilibrium error ${worst.toExponential(1)}` : ''}${extra}`,
    };
  }
}
export { now };
export type { FEBeam, V3 };

/** Linear combination of solved cases (valid for linear analyses only). */
export function superpose(name: string, cases: CaseResult[], factors: number[]): CaseResult {
  const mix = (key: 'u' | 'reactions' | 'beamQ' | 'beamD' | 'beamW' | 'shellS' | 'springF' | 'solidS' | 'solidN') => {
    const out = new Float64Array(cases[0][key]?.length ?? 0);
    factors.forEach((f, i) => { if (f !== 0) { const src = cases[i][key]; if (src) for (let j = 0; j < src.length; j++) out[j] += f * src[j]; } });
    return out;
  };
  const applied = [0, 0, 0], reactions = [0, 0, 0];
  let error = 0, maxResidual = 0;
  factors.forEach((f, i) => {
    const q = cases[i].equilibrium;
    for (let d = 0; d < 3; d++) { applied[d] += f * q.applied[d]; reactions[d] += f * q.reactions[d]; }
    maxResidual += Math.abs(f) * q.maxResidual;
  });
  error = Math.hypot(applied[0] + reactions[0], applied[1] + reactions[1], applied[2] + reactions[2]);
  const R = mix('reactions');
  let ref = Math.max(Math.hypot(...applied), Math.hypot(...reactions), 1e-300);
  for (let i = 0; i < R.length; i++) if (i % 6 < 3) ref = Math.max(ref, Math.abs(R[i]));
  return { name, u: mix('u'), reactions: R, beamQ: mix('beamQ'), beamD: mix('beamD'), beamW: mix('beamW'), shellS: mix('shellS'), springF: mix('springF'), ...(cases[0].solidS ? { solidS: mix('solidS'), solidN: mix('solidN') } : {}), equilibrium: { applied, reactions, error, relError: error / ref, maxResidual }, active: null, iterations: 1 };
}
