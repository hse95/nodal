/**
 * Nonlinear static and nonlinear time history analysis with material nonlinearity.
 *
 * Elements. Frame elements with a fiber section are force-based fiber elements (fiber.ts); links follow links.ts; tension-only,
 * compression-only and cable members are one-way bars; every other element keeps its linear stiffness. Geometry is linear, P-Δ
 * (each member's axial force times its chord rotation; for elastic members the consistent geometric stiffness used by the
 * second-order analysis), or co-rotational (large displacements of frame members, trusses and cables, corot.ts).
 *
 * All elements work directly on the equations: with u_e = A x + λs u0 (constraints, rotated supports and settlements folded
 * into A and u0), an element gives A^T f and A^T k A, so rigid diaphragms need no special treatment.
 *
 * A trial state is always measured from the last converged (committed) state. When a step does not converge it is thrown away
 * and repeated in smaller parts; when the smallest part fails too, the analysis stops and says so.
 */
import { coarseWarning } from './refine';
import { kinOf, memberForces } from './post';
import type { FEModel, FiberSection } from './model';
import { nodeCount, nodeXYZ } from './model';
import { FESystem, FEResult, CaseLoads, CaseResult, ModelError, ElementState, now } from './system';
import type { AnalysisOptions } from './analysis';
import { checkModel, refuseTendons, subspaceIteration } from './analysis';
import { SymCSC, Factor } from './sparse';
import { factorize, solverKernel } from './factor';
import { Mat, zeros, matMul, matVec, tMatVec, localGeometric, endForces, BeamKin } from './beam';
import { CompiledSection, FiberElement } from './fiber';
import { LinkElement, linkDeformation, linkGeometric, linkLength } from './links';
import { CorotElement, corotForces, expSO3, localK7, mm } from './corot';
import { parseDirection } from './pushover';

export interface NLOptions {
  geometry?: 'linear' | 'pdelta' | 'corot';
  /** Load case or combination applied first and kept on; number of steps for it. */
  gravity?: string; gravitySteps?: number;
  /** Residual tolerance relative to the force level, and iterations per step. */
  tol?: number; maxIter?: number;
  // Nonlinear static
  /** Load factor control, or displacement control of one node; pattern: uniform, triangular, mode, or a load set name. */
  control?: 'load' | 'displacement'; pattern?: string; direction?: string; node?: number;
  /** Targets passed one after the other (displacements [m] or load factors), and the largest increment. */
  protocol?: number[]; step?: number;
  /** Stop when the load falls to this share of its peak (single target only; 0 = never). */
  drop?: number;
  // Nonlinear time history
  /** Ground accelerations in g along X, Y and Z (rows of time and value), and a load set with its own record of factors. */
  ground?: (number[][] | null)[]; input?: string; record?: number[][];
  dt?: number; duration?: number;
  /** Rayleigh damping ratio, its two periods (0 = chosen from the modes), and the stiffness it is proportional to. */
  damping?: number; periodA?: number; periodB?: number; dampingStiffness?: 'committed' | 'initial';
  /** Hilber–Hughes–Taylor parameter, 0 (average acceleration) to −1/3. */
  alpha?: number;
  consistentMass?: boolean;
  /** Nodes whose displacements are recorded, the direction of the main one (0..5), stored frames, and stored sections. */
  monitors?: number[]; dof?: number; frames?: number; sections?: number;
}

export interface NLLinkHistory { id: string; index: number; dirs: number[]; d: number[][]; f: number[][] }
/** History of one integration point: axial strain, curvatures and forces (moments as vectors about local y and z). */
export interface NLSectionHistory { id: string; e: number; ip: number; x: number; demand: number; e0: number[]; ky: number[]; kz: number[]; N: number[]; My: number[]; Mz: number[] }
export interface NLEnergy { input: number[]; kinetic: number[]; damping: number[]; members: number[]; links: number[]; strain: number[]; error: number[] }
export interface NLInfo {
  type: 'static' | 'history'; completed: boolean; stop: string; geometry: string;
  /** Time [s] (history) or load factor (static) at every recorded step. */
  t: number[];
  /** Static: control displacement and total lateral load at every recorded step. */
  disp?: number[]; shear?: number[];
  /** Displacements X, Y, Z of the recorded nodes and of the diaphragm masters. */
  nodes: { label: string; node: number; u: number[][] }[];
  /** Time history: base shear in X, Y, Z from the resisting forces of the structure. */
  base?: number[][];
  links: NLLinkHistory[]; sections: NLSectionHistory[]; energy: NLEnergy;
  convergence: { steps: number; increments: number; cuts: number; iterations: number; factorizations: number; maxIterations: number; tol: number; worst: number };
  /** Largest unbalance of the energy balance relative to the largest input (or stored) energy. */
  energyError: number; seconds: number; fiberElements: number; fibers: number;
}

const dot = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const NOTE = 'Nonlinear results depend on modeling choices. For research and teaching; not a code evaluation.';

// ---- elements on the equations -----------------------------------------------------------------
interface Work { mat: number; geo: number; load: number }
abstract class El {
  /** Equations, and the global nodal displacements as A x + λs u0. */
  readonly eqs: Int32Array; readonly n: number; readonly A: Mat; readonly u0: number[]; readonly pos: Int32Array;
  readonly f: Float64Array; readonly K: Float64Array; readonly u = new Float64Array(12);
  constructor(readonly core: Core, readonly e: number) {
    const sys = core.sys, dofs = sys.elementDofs(e), { eqs, T } = sys.reducedEqs(dofs);
    const keep: number[] = []; eqs.forEach((q, i) => { if (q >= 0) keep.push(i); });
    this.eqs = Int32Array.from(keep, i => eqs[i]); this.n = keep.length;
    // Solver DOFs from equations, then global axes from the axes of rotated supports.
    let A = zeros(12, this.n), u0 = dofs.map(i => (sys.fixed[i] === 1 ? sys.presc[i] : 0));
    if (T) { const at = new Map(keep.map((k, j) => [k, j])); T.forEach((row, i) => { for (const t of row) A[i][at.get(t.k)!] += t.c; }); }
    else keep.forEach((k, j) => { A[k][j] = 1; });
    const nodes = sys.elNodes[e];
    if (nodes.some(n => sys.nodeAxes.has(n))) {
      const Q = zeros(12); for (let i = 0; i < 12; i++) Q[i][i] = 1;
      nodes.forEach((n, a) => { const X = sys.nodeAxes.get(n); if (X) for (const o of [6 * a, 6 * a + 3]) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) Q[o + i][o + j] = X[3 * j + i]; });
      A = this.n ? matMul(Q, A) : A; u0 = matVec(Q, u0);
    }
    this.A = A; this.u0 = u0; this.f = new Float64Array(this.n); this.K = new Float64Array(this.n * this.n);
    this.pos = new Int32Array(this.n * this.n).fill(-1);
    const { colPtr, rowIdx } = sys.pattern;
    for (let a = 0; a < this.n; a++) for (let b = 0; b < this.n; b++) {
      const i = this.eqs[a], j = this.eqs[b]; if (i > j) continue;
      let lo = colPtr[j], hi = colPtr[j + 1] - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (rowIdx[m] < i) lo = m + 1; else hi = m; }
      this.pos[a * this.n + b] = lo;
    }
  }
  /** C A (rows in terms of the equations) and C u0, as flat arrays. */
  protected rows(C: Mat): { B: Float64Array; b0: Float64Array } {
    const m = C.length, B = new Float64Array(m * this.n), b0 = Float64Array.from(matVec(C, this.u0));
    for (let i = 0; i < m; i++) for (let k = 0; k < 12; k++) { const c = C[i][k]; if (c !== 0) for (let j = 0; j < this.n; j++) B[i * this.n + j] += c * this.A[k][j]; }
    return { B, b0 };
  }
  /** B x + λs b0 for the trial displacements (or another vector on the equations, without settlements). */
  protected mul(B: Float64Array, b0: Float64Array | null, out: Float64Array, x = this.core.x): void {
    const n = this.n, m = out.length, ls = b0 ? this.core.ls : 0;
    for (let i = 0; i < m; i++) { let s = b0 ? ls * b0[i] : 0; for (let j = 0; j < n; j++) s += B[i * n + j] * x[this.eqs[j]]; out[i] = s; }
  }
  protected addT(B: Float64Array, i: number, c: number): void { if (c !== 0) for (let j = 0, o = i * this.n; j < this.n; j++) this.f[j] += c * B[o + j]; }
  protected addKK(a: Float64Array, i: number, b: Float64Array, k: number, c: number): void {
    if (c === 0) return;
    const n = this.n, K = this.K, oa = i * n, ob = k * n;
    for (let p = 0; p < n; p++) { const q = c * a[oa + p]; if (q !== 0) for (let r = 0; r < n; r++) K[p * n + r] += q * b[ob + r]; }
  }
  /** Trial state from core.x. False when the element found no equilibrium. */
  abstract update(): boolean;
  /** Has the tangent changed since the last form()? */
  abstract changed(): boolean;
  /** Tangent into K; `material` leaves the geometric part out (for Rayleigh damping). */
  abstract form(material: boolean): void;
  abstract commit(): Work;
  abstract revert(): void;
  stored(): number { return 0; }
  /** Local end forces (12) and global nodal forces (12) of the committed state. */
  abstract ends(): ElementState | null;
  isLink = false;
}

/** Simply supported basic system: v = T d for the local end displacements d. */
function basicRows(L: number): Mat {
  const T = zeros(6, 12), i = 1 / L;
  T[0][0] = -1; T[0][6] = 1;
  for (const [r, c] of [[1, 5], [2, 11]]) { T[r][c] = 1; T[r][1] += i; T[r][7] -= i; }
  for (const [r, c] of [[3, 4], [4, 10]]) { T[r][c] = 1; T[r][2] -= i; T[r][8] += i; }
  T[5][3] = -1; T[5][9] = 1;
  return T;
}
const chordRows = (): Mat => { const T = zeros(2, 12); T[0][1] = -1; T[0][7] = 1; T[1][2] = -1; T[1][8] = 1; return T; };

class FiberEl extends El {
  readonly fe: FiberElement; readonly kin: BeamKin; readonly L: number;
  private readonly B: Float64Array; private readonly b0: Float64Array; private readonly Tb: Mat; private readonly C: Float64Array; private readonly c0: Float64Array;
  readonly v = new Float64Array(6); private readonly dy = new Float64Array(2); private readonly dyc = new Float64Array(2); private Nc = 0;
  private readonly kf = new Float64Array(26); readonly sp: Float64Array;
  /** Per load group: section forces on a simple span, support forces of that span (6 local), free thermal deformation. */
  readonly loads: { sp: Float64Array; r: number[]; vth: Float64Array }[] = [];
  readonly pd: boolean;
  constructor(core: Core, e: number, sec: CompiledSection) {
    super(core, e);
    const m = core.model, b = m.beams[e], mat = m.materials[b.mat], s = m.sections[b.sec], kin = core.sys.kin[e];
    this.kin = kin; this.L = kin.L; this.pd = core.geometry === 'pdelta';
    this.fe = new FiberElement(sec, kin.L, b.fiber!.nip, mat.G * s.J, b.shear ? mat.G * s.Asy : 0, b.shear ? mat.G * s.Asz : 0, releasedBasic(b.id, b.rel), b.fiber!.slip, core.joint(b.fiber!));
    this.Tb = matMul(basicRows(kin.L), kin.Tg);
    ({ B: this.B, b0: this.b0 } = this.rows(this.Tb));
    ({ B: this.C, b0: this.c0 } = this.rows(matMul(chordRows(), kin.Tg)));
    this.sp = new Float64Array(3 * this.fe.nip);
  }
  private readonly th = new Float64Array(6); private readonly thc = new Float64Array(6);
  private loadState(): void { loadState(this.core, this.loads, this.sp, this.th); for (let i = 0; i < 6; i++) this.v[i] -= this.th[i]; }
  update(): boolean {
    this.mul(this.B, this.b0, this.v); this.loadState();
    if (!this.fe.update(this.v, this.sp)) return false;
    const q = this.fe.q; this.f.fill(0);
    for (let i = 0; i < 6; i++) this.addT(this.B, i, q[i]);
    if (this.pd) { this.mul(this.C, this.c0, this.dy); this.addT(this.C, 0, q[0] / this.L * this.dy[0]); this.addT(this.C, 1, q[0] / this.L * this.dy[1]); }
    return true;
  }
  changed(): boolean {
    const k = this.fe.kb, o = this.kf; let mx = 0, d = 0;
    for (let i = 0; i < 25; i += 6) mx = Math.max(mx, Math.abs(k[i]));
    for (let i = 0; i < 25; i++) d = Math.max(d, Math.abs(k[i] - o[i]));
    return d > 1e-10 * mx || (this.pd && Math.abs(this.fe.q[0] - o[25]) > 1e-3 * this.fe.sec.scale[0]);
  }
  form(material: boolean): void {
    const k = this.fe.kb, K = this.K, n = this.n, B = this.B; K.fill(0);
    // K = Bᵀ kb B
    for (let i = 0; i < 5; i++) {
      R1.fill(0, 0, n);
      for (let j = 0; j < 5; j++) { const c = k[5 * i + j]; if (c !== 0) for (let r = 0; r < n; r++) R1[r] += c * B[j * n + r]; }
      for (let p = 0; p < n; p++) { const c = B[i * n + p]; if (c !== 0) for (let r = 0; r < n; r++) K[p * n + r] += c * R1[r]; }
    }
    this.addKK(B, 5, B, 5, this.fe.kt);
    if (!material) {
      if (this.pd) { const c = this.fe.q[0] / this.L; this.addKK(this.C, 0, this.C, 0, c); this.addKK(this.C, 1, this.C, 1, c); }
      this.kf.set(k); this.kf[25] = this.fe.q[0];
    }
  }
  commit(): Work {
    const th = thermalWork(this.fe, this.th, this.thc), w = this.fe.commit(), N = this.fe.qc[0]; let geo = 0;
    if (this.pd) { for (let i = 0; i < 2; i++) geo += 0.5 * (this.Nc * this.dyc[i] + N * this.dy[i]) / this.L * (this.dy[i] - this.dyc[i]); this.dyc.set(this.dy); this.Nc = N; }
    return { mat: w.work, geo, load: w.load - th };
  }
  revert(): void { this.fe.revert(); this.dy.set(this.dyc); }
  override stored(): number { return this.fe.stored(); }
  /** End forces of the basic forces plus the supports of the simple span under the member loads. */
  protected local(): number[] {
    const q = tMatVec(basicRows(this.L), this.fe.qc);
    this.loads.forEach((l, g) => { const s = this.core.s[g]; if (s !== 0) for (let i = 0; i < 3; i++) { q[i] -= s * l.r[i]; q[6 + i] -= s * l.r[3 + i]; } });
    return q;
  }
  ends(): ElementState {
    const q = this.local(), N = this.fe.qc[0];
    if (this.pd) for (let i = 0; i < 2; i++) { const c = N / this.L * this.dyc[i]; q[1 + i] -= c; q[7 + i] += c; }
    return { q, f: tMatVec(this.kin.Tg, q) };
  }
}
const R1 = new Float64Array(64);
/** Section forces and free thermal deformation of the member loads with their current factors. */
function loadState(core: Core, loads: FiberEl['loads'], sp: Float64Array, th: Float64Array): void {
  sp.fill(0); th.fill(0);
  loads.forEach((l, g) => { const s = core.s[g]; if (s === 0) return; for (let i = 0; i < sp.length; i++) sp[i] += s * l.sp[i]; for (let i = 0; i < 6; i++) th[i] += s * l.vth[i]; });
}
/** Work of the basic forces on the change of the free thermal deformation, which is not part of the strain work. */
function thermalWork(fe: FiberElement, th: Float64Array, thc: Float64Array): number { let w = 0; for (let i = 0; i < 6; i++) w += 0.5 * (fe.q[i] + fe.qc[i]) * (th[i] - thc[i]); thc.set(th); return w; }
/** Basic forces that vanish because of end releases. */
function releasedBasic(id: string, rel: boolean[]): boolean[] {
  if (rel[1] || rel[2] || rel[7] || rel[8]) throw new ModelError(`Element "${id}" has a fiber section and a released end translation (uy or uz). Fiber elements accept releases of rotations and of ux only; put a Link there instead.`);
  return [rel[0] || rel[6], rel[5], rel[11], rel[4], rel[10], rel[3] || rel[9]];
}

/** Tension-only, compression-only and cable members; geometric stiffness of a string with P-Δ. */
class BarEl extends El {
  private readonly B: Float64Array; private readonly b0: Float64Array; private readonly C: Float64Array; private readonly c0: Float64Array;
  private readonly v = new Float64Array(1); private readonly dy = new Float64Array(2); private readonly dyc = new Float64Array(2); private vc = 0;
  readonly k: number; private readonly sign: number; readonly N0: number[] = []; pre = 0; N = 0; private Nc = 0; private on = true; private kf = NaN; private Nf = NaN; readonly L: number;
  /** Initial force (pretension and temperature), trial and committed. */
  private i0 = 0; private i0c = 0;
  constructor(core: Core, e: number) {
    super(core, e);
    const m = core.model, b = m.beams[e], kin = core.sys.kin[e]; this.L = kin.L;
    this.k = m.materials[b.mat].E * m.sections[b.sec].A / kin.L; this.sign = b.type === 'compression' ? -1 : 1; this.pre = core.sys.effPre(e);
    const r = zeros(1, 12); r[0][0] = -1; r[0][6] = 1;
    ({ B: this.B, b0: this.b0 } = this.rows(matMul(r, kin.Tg))); ({ B: this.C, b0: this.c0 } = this.rows(matMul(chordRows(), kin.Tg)));
  }
  update(): boolean {
    this.mul(this.B, this.b0, this.v);
    let N0 = this.core.ls * this.pre; this.N0.forEach((x, g) => { N0 += this.core.s[g] * x; });
    const N = this.k * this.v[0] + N0; this.i0 = N0;
    this.on = N * this.sign >= 0; this.N = this.on ? N : 0;
    this.f.fill(0); this.addT(this.B, 0, this.N);
    if (this.core.geometry !== 'linear') { this.mul(this.C, this.c0, this.dy); for (let i = 0; i < 2; i++) this.addT(this.C, i, this.N / this.L * this.dy[i]); }
    return true;
  }
  changed(): boolean { return (this.on ? this.k : 0) !== this.kf || (this.core.geometry !== 'linear' && Math.abs(this.N - this.Nf) > 1e-5 * this.k * this.L); }
  form(material: boolean): void {
    this.K.fill(0); if (this.on) this.addKK(this.B, 0, this.B, 0, this.k);
    if (material) return;
    if (this.core.geometry !== 'linear') for (let i = 0; i < 2; i++) this.addKK(this.C, i, this.C, i, this.N / this.L);
    this.kf = this.on ? this.k : 0; this.Nf = this.N;
  }
  commit(): Work {
    const load = 0.5 * (this.N + this.Nc) * (this.i0 - this.i0c) / this.k, mat = 0.5 * (this.N + this.Nc) * (this.v[0] - this.vc) + load; let geo = 0; this.i0c = this.i0;
    if (this.core.geometry !== 'linear') for (let i = 0; i < 2; i++) geo += 0.5 * (this.Nc * this.dyc[i] + this.N * this.dy[i]) / this.L * (this.dy[i] - this.dyc[i]);
    this.vc = this.v[0]; this.Nc = this.N; this.dyc.set(this.dy);
    return { mat, geo, load };
  }
  revert(): void { this.N = this.Nc; this.v[0] = this.vc; this.dy.set(this.dyc); }
  override stored(): number { return this.Nc * this.Nc / (2 * this.k); }
  ends(): ElementState {
    const q = new Array<number>(12).fill(0), feq = this.core.lineFeq(this.e); q[0] = -this.Nc; q[6] = this.Nc;
    if (this.core.geometry !== 'linear') for (let i = 0; i < 2; i++) { const c = this.Nc / this.L * this.dyc[i]; q[1 + i] -= c; q[7 + i] += c; }
    for (let i = 0; i < 12; i++) q[i] -= feq[i];
    return { q, f: tMatVec(this.core.sys.kin[this.e].Tg, q) };
  }
}

/** Geometric part of an elastic member with P-Δ: f = N G u with the current axial force (the elastic part is in the linear stiffness). */
class PDeltaEl extends El {
  private readonly G: Float64Array; private readonly g0: Float64Array; private readonly a: Float64Array; private readonly a0: Float64Array;
  readonly N0: number[] = []; N = 0; private Nc = 0; private Nf = NaN; private readonly gx: Float64Array; private readonly gc: Float64Array; private readonly EA: number; private readonly t = new Float64Array(1); private xe: Float64Array; private xc: Float64Array;
  constructor(core: Core, e: number) {
    super(core, e);
    const m = core.model, b = m.beams[e], kin = core.sys.kin[e], s = m.sections[b.sec], n = this.n;
    this.EA = m.materials[b.mat].E * s.A;
    const { B, b0 } = this.rows(kin.B), G1 = localGeometric(1, kin.L, kin.axialOnly);
    this.G = new Float64Array(n * n); this.g0 = new Float64Array(n);
    for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) { const c = G1[i][j]; if (c === 0) continue; for (let p = 0; p < n; p++) { const q = c * B[i * n + p]; if (q !== 0) { this.g0[p] += q * b0[j]; for (let r = 0; r < n; r++) this.G[p * n + r] += q * B[j * n + r]; } } }
    // Mean axial force of the linear stiffness, as in the second-order analysis: (q6 − q0)/2.
    const ax = zeros(1, 12); for (let j = 0; j < 12; j++) ax[0][j] = kin.k[0][0] * (kin.B[6][j] - kin.B[0][j]);
    ({ B: this.a, b0: this.a0 } = this.rows(ax));
    this.gx = new Float64Array(n); this.gc = new Float64Array(n); this.xe = new Float64Array(n); this.xc = new Float64Array(n);
  }
  update(): boolean {
    this.mul(this.a, this.a0, this.t);
    let N = this.t[0]; this.N0.forEach((x, g) => { N += this.core.s[g] * x; });
    this.N = N; this.mul(this.G, this.g0, this.gx);
    for (let i = 0; i < this.n; i++) { this.f[i] = N * this.gx[i]; this.xe[i] = this.core.x[this.eqs[i]]; }
    return true;
  }
  changed(): boolean { return !(Math.abs(this.N - this.Nf) <= 1e-5 * this.EA); }
  form(material: boolean): void { if (material) { this.K.fill(0); return; } for (let i = 0; i < this.K.length; i++) this.K[i] = this.N * this.G[i]; this.Nf = this.N; }
  commit(): Work { let geo = 0; for (let i = 0; i < this.n; i++) geo += 0.5 * (this.N * this.gx[i] + this.Nc * this.gc[i]) * (this.xe[i] - this.xc[i]); this.Nc = this.N; this.gc.set(this.gx); this.xc.set(this.xe); return { mat: 0, geo, load: 0 }; }
  revert(): void { this.N = this.Nc; this.gx.set(this.gc); this.xe.set(this.xc); }
  ends(): null { return null; }
  get axial(): number { return this.Nc; }
}

class LinkEl extends El {
  readonly link: LinkElement; private readonly B: Float64Array; private readonly b0: Float64Array; private readonly Q: Float64Array; private readonly q0: Float64Array;
  private readonly d = new Float64Array(6); private readonly v = new Float64Array(6); private readonly q = new Float64Array(12); private readonly qc = new Float64Array(12);
  private readonly kf = new Float64Array(8).fill(NaN); private readonly G: Mat; private readonly D: Mat; private readonly R: Mat; private Nc = 0; readonly pd: boolean;
  constructor(core: Core, e: number, readonly index: number) {
    super(core, e); this.isLink = true; this.pd = core.geometry !== 'linear';
    const l = core.model.links![index], L = linkLength(core.model, l), R = zeros(12);
    for (const o of [0, 3, 6, 9]) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) R[o + i][o + j] = l.axes[3 * i + j];
    try { this.link = new LinkElement(l.id, l.laws); } catch (x) { throw new ModelError((x as Error).message); }
    this.D = linkDeformation(L); this.G = linkGeometric(L); this.R = R;
    ({ B: this.B, b0: this.b0 } = this.rows(matMul(this.D, R))); ({ B: this.Q, b0: this.q0 } = this.rows(R));
  }
  private geo(q: Float64Array, N: number, i: number): number { let s = 0; for (let j = 0; j < 12; j++) s += this.G[i][j] * q[j]; return N * s; }
  update(): boolean {
    const c = this.core;
    this.mul(this.B, this.b0, this.d); if (c.dt > 0) this.mul(this.B, null, this.v, c.v); else this.v.fill(0);
    this.link.update(this.d, this.v, c.dt, c.dvdx);
    this.f.fill(0); for (let i = 0; i < 6; i++) this.addT(this.B, i, this.link.f[i]);
    if (this.pd) { this.mul(this.Q, this.q0, this.q); const N = this.link.f[0]; if (N !== 0) for (let i = 0; i < 12; i++) this.addT(this.Q, i, this.geo(this.q, N, i)); }
    return true;
  }
  changed(): boolean { const k = this.link.k; for (let i = 0; i < 7; i++) if (!(Math.abs(k[i] - this.kf[i]) <= 1e-9 * Math.max(Math.abs(k[i]), Math.abs(this.kf[i])))) return true; return this.pd && Math.abs(this.link.f[0] - this.kf[7]) > 1e-2 * Math.abs(this.kf[7]); }
  form(material: boolean): void {
    this.K.fill(0); if (material) return;            // stiffness-proportional damping leaves the links out
    const k = this.link.k; for (let i = 0; i < 6; i++) this.addKK(this.B, i, this.B, i, k[i]);
    if (k[6] !== 0) { this.addKK(this.B, 1, this.B, 2, k[6]); this.addKK(this.B, 2, this.B, 1, k[6]); }
    const N = this.link.f[0];
    if (this.pd && N !== 0) for (let i = 0; i < 12; i++) for (let j = 0; j < 12; j++) if (this.G[i][j] !== 0) this.addKK(this.Q, i, this.Q, j, N * this.G[i][j]);
    for (let i = 0; i < 7; i++) this.kf[i] = k[i]; this.kf[7] = N;
  }
  commit(): Work {
    const mat = this.link.commit(); let geo = 0;
    if (this.pd) { const N = this.link.fc[0]; for (let i = 0; i < 12; i++) geo += 0.5 * (this.geo(this.q, N, i) + this.geo(this.qc, this.Nc, i)) * (this.q[i] - this.qc[i]); this.qc.set(this.q); this.Nc = N; }
    return { mat, geo, load: 0 };
  }
  revert(): void { this.link.revert(); this.q.set(this.qc); }
  override stored(): number { return this.link.stored(); }
  ends(): ElementState {
    const p = tMatVec(this.D, this.link.fc); if (this.pd) for (let i = 0; i < 12; i++) p[i] += this.geo(this.qc, this.link.fc[0], i);
    // Results list the six forces at end b: use the force law values there, not the statically equivalent end moments.
    const q = [...p]; for (let i = 0; i < 6; i++) q[6 + i] = this.link.fc[i];
    return { q, f: tMatVec(this.R, p) };
  }
}

/**
 * Co-rotational frame member: elastic (7 × 7 stiffness) or with a fiber element in the basic system that moves with the
 * chord. The tangent is the material part from the exact force transformation plus the geometric part by central
 * differences at constant local forces, made symmetric. Rotations within one step are one rotation vector per node.
 */
class CorotEl extends El {
  readonly fe: FiberElement | null; readonly el: CorotElement; readonly kin: BeamKin; readonly loads: FiberEl['loads'] = [];
  private readonly Rc = [EYE.slice(), EYE.slice()]; private readonly uc = new Float64Array(12); private readonly X: number[][];
  private p: number[] = [0, 0, 0, 0, 0, 0, 0]; private sv: number[] = [0, 0, 0, 0, 0, 0, 0]; private pc = this.p; private sc = this.sv; private fg: number[] = new Array(12).fill(0); private fc = this.fg;
  private readonly v = new Float64Array(6); readonly sp: Float64Array; private formed = false; private conf: { x: number[][]; R: number[][] } = { x: [], R: [] }; private moved = true;
  private readonly Af: Float64Array; private readonly a0: Float64Array;
  constructor(core: Core, e: number, sec: CompiledSection | null) {
    super(core, e);
    const m = core.model, b = m.beams[e], kin = core.sys.kin[e], mat = m.materials[b.mat], s = m.sections[b.sec]; this.kin = kin;
    this.fe = sec ? new FiberElement(sec, kin.L, b.fiber!.nip, mat.G * s.J, b.shear ? mat.G * s.Asy : 0, b.shear ? mat.G * s.Asz : 0, releasedBasic(b.id, b.rel), b.fiber!.slip, core.joint(b.fiber!)) : null;
    this.el = { n: b.n, R0: [0, 1, 2].flatMap(i => [0, 1, 2].map(j => kin.R[3 * j + i])), off: b.off ? [[...b.off[0]], [...b.off[1]]] : [[0, 0, 0], [0, 0, 0]], l0: kin.L, K7: localK7(kin.k, kin.released) };
    this.sp = new Float64Array(this.fe ? 3 * this.fe.nip : 0);
    this.X = b.n.map(n => { const q = nodeXYZ(m, n); return [q.x, q.y, q.z]; });
    const I = zeros(12); for (let i = 0; i < 12; i++) I[i][i] = 1;
    ({ B: this.Af, b0: this.a0 } = this.rows(I));
  }
  private fiberLaw = (p: number[]): number[] => {
    const v = this.v, fe = this.fe!; v[0] = p[0]; v[1] = p[3]; v[2] = p[6]; v[3] = p[2]; v[4] = p[5]; v[5] = p[4] - p[1];
    loadState(this.core, this.loads, this.sp, this.th); for (let i = 0; i < 6; i++) v[i] -= this.th[i];
    this.ok = fe.update(v, this.sp);
    const q = fe.q; return [q[0], -q[5], q[3], q[1], q[5], q[4], q[2]];
  };
  private ok = true; private readonly th = new Float64Array(6); private readonly thc = new Float64Array(6);
  update(): boolean {
    this.mul(this.Af, this.a0, this.u);
    const x = this.X.map((q, k) => q.map((c, i) => c + this.u[6 * k + i])), R = [0, 1].map(k => mm(expSO3([3, 4, 5].map(i => this.u[6 * k + i] - this.uc[6 * k + i])), this.Rc[k]));
    this.ok = true;
    let r; try { r = corotForces(this.el, x[0], x[1], R[0], R[1], this.fe ? this.fiberLaw : undefined); } catch { return false; }
    if (!this.ok || !r.f.every(Number.isFinite)) return false;
    this.p = r.p; this.sv = r.s; this.fg = r.f; this.conf = { x, R }; this.moved = true;
    for (let j = 0; j < this.n; j++) { let q = 0; for (let k = 0; k < 12; k++) q += this.A[k][j] * r.f[k]; this.f[j] = q; }
    return true;
  }
  changed(): boolean { return this.moved || !this.formed; }
  form(material: boolean): void {
    const { x, R } = this.conf, B: number[][] = [];     // B[i] = nodal forces of a unit local force i
    for (let i = 0; i < 7; i++) { const s = [0, 0, 0, 0, 0, 0, 0]; s[i] = 1; B.push(corotForces(this.el, x[0], x[1], R[0], R[1], () => s).f); }
    let k7: Mat = this.el.K7;
    if (this.fe) { const kb = this.fe.kb, kt = this.fe.kt, at = [0, -1, 3, 1, -1, 4, 2]; k7 = at.map((a, i) => at.map((b, j) => (a >= 0 && b >= 0 ? kb[5 * a + b] : (i === 1 || i === 4) && (j === 1 || j === 4) ? (i === j ? kt : -kt) : 0))); }
    const K = zeros(12);
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) { const c = k7[i][j]; if (c !== 0) for (let a = 0; a < 12; a++) { const q = c * B[i][a]; if (q !== 0) for (let b = 0; b < 12; b++) K[a][b] += q * B[j][b]; } }
    if (!material) {
      const G = zeros(12), ht = 1e-6 * this.el.l0, hr = 1e-6, law = () => this.sv;
      for (let c = 0; c < 12; c++) {
        const nd = c < 6 ? 0 : 1, i = c % 6, h = i < 3 ? ht : hr, cols = [1, -1].map(sg => {
          const y = x.map(q => [...q]), S = [R[0], R[1]];
          if (i < 3) y[nd][i] += sg * h; else { const w = [0, 0, 0]; w[i - 3] = sg * h; S[nd] = mm(expSO3(w), R[nd]); }
          return corotForces(this.el, y[0], y[1], S[0], S[1], law).f;
        });
        for (let a = 0; a < 12; a++) G[a][c] = (cols[0][a] - cols[1][a]) / (2 * h);
      }
      for (let a = 0; a < 12; a++) for (let b = 0; b < 12; b++) K[a][b] += (G[a][b] + G[b][a]) / 2;
      this.moved = false; this.formed = true;
    }
    const n = this.n, KA = zeros(12, n);
    for (let a = 0; a < 12; a++) for (let c = 0; c < 12; c++) { const q = K[a][c]; if (q !== 0) for (let j = 0; j < n; j++) KA[a][j] += q * this.A[c][j]; }
    this.K.fill(0); for (let k = 0; k < 12; k++) for (let i = 0; i < n; i++) { const q = this.A[k][i]; if (q !== 0) for (let j = 0; j < n; j++) this.K[i * n + j] += q * KA[k][j]; }
  }
  commit(): Work {
    let mat = 0, load = 0;
    if (this.fe) { const th = thermalWork(this.fe, this.th, this.thc), w = this.fe.commit(); mat = w.work; load = w.load - th; } else for (let i = 0; i < 7; i++) mat += 0.5 * (this.sv[i] + this.sc[i]) * (this.p[i] - this.pc[i]);
    this.uc.set(this.u); this.Rc[0] = this.conf.R[0]; this.Rc[1] = this.conf.R[1]; this.pc = this.p; this.sc = this.sv; this.fc = this.fg;
    return { mat, geo: 0, load };
  }
  revert(): void { this.fe?.revert(); this.p = this.pc; this.sv = this.sc; this.fg = this.fc; this.moved = true; }
  override stored(): number { if (this.fe) return this.fe.stored(); let u = 0; for (let i = 0; i < 7; i++) u += 0.5 * this.pc[i] * this.sc[i]; return u; }
  ends(): ElementState {
    const c = this.core, feq = c.lineFeq(this.e), fl = tMatVec(this.fe ? this.kin.Tg : this.kin.B, feq), f = this.fc.map((x, i) => x - fl[i]);
    let q: number[];
    if (this.fe) { q = tMatVec(basicRows(this.kin.L), this.fe.qc); for (let i = 0; i < 12; i++) q[i] -= feq[i]; }
    else {
      const p = this.pc, kin = this.kin; let d = [0, 0, 0, p[1], p[2], p[3], p[0], 0, 0, p[4], p[5], p[6]];
      if (kin.Tc) { d = matVec(kin.Tc, d); kin.released.forEach((ci, a) => { let s = 0; kin.released.forEach((cj, b) => { s += kin.kccInv![a][b] * feq[cj]; }); d[ci] += s; }); }
      q = endForces(kin, d, feq);
    }
    return { q, f };
  }
}
const EYE = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Truss, cable, tension-only or compression-only bar on its current chord. */
class CorotBar extends El {
  private readonly X: number[]; private readonly EA: number; private readonly L0: number; private readonly eps0: number; private readonly type: string; readonly N0: number[] = [];
  private readonly Af: Float64Array; private readonly a0: Float64Array; private readonly d = [0, 0, 0]; private l = 0; private lc: number; N = 0; private Nc = 0; private on = true; private readonly fg = new Float64Array(12); private fc = new Float64Array(12); private moved = true; private ls = 0;
  constructor(core: Core, e: number) {
    super(core, e);
    const m = core.model, b = m.beams[e], a = nodeXYZ(m, b.n[0]), c = nodeXYZ(m, b.n[1]);
    this.X = [c.x - a.x, c.y - a.y, c.z - a.z]; this.L0 = Math.hypot(...this.X); this.EA = m.materials[b.mat].E * m.sections[b.sec].A; this.type = b.type;
    this.eps0 = (1 + b.pre / this.EA) / (b.l0 > 0 ? b.l0 : 1) - 1; this.lc = this.L0;
    const I = zeros(12); for (let i = 0; i < 12; i++) I[i][i] = 1;
    ({ B: this.Af, b0: this.a0 } = this.rows(I));
  }
  private get Ln(): number { return this.L0 / (1 + this.core.ls * this.eps0); }
  update(): boolean {
    this.mul(this.Af, this.a0, this.u);
    const d = this.d; for (let i = 0; i < 3; i++) d[i] = this.X[i] + this.u[6 + i] - this.u[i];
    const l = Math.hypot(d[0], d[1], d[2]); if (!(l > 0)) return false;
    this.l = l; let N = this.EA * (l - this.Ln) / this.Ln; this.N0.forEach((x, g) => { N += this.core.s[g] * x; });
    this.on = !((this.type === 'cable' || this.type === 'tension') && N < 0) && !(this.type === 'compression' && N > 0); this.N = this.on ? N : 0;
    this.fg.fill(0); for (let i = 0; i < 3; i++) { this.fg[i] = -this.N * d[i] / l; this.fg[6 + i] = -this.fg[i]; }
    for (let j = 0; j < this.n; j++) { let q = 0; for (let k = 0; k < 12; k++) q += this.Af[k * this.n + j] * this.fg[k]; this.f[j] = q; }
    this.moved = true;
    return true;
  }
  changed(): boolean { return this.moved; }
  form(material: boolean): void {
    this.K.fill(0); const l = this.l, km = this.on ? this.EA / this.Ln : 0, kg = material ? 0 : this.N / l;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const c = km * this.d[i] * this.d[j] / (l * l) + kg * ((i === j ? 1 : 0) - this.d[i] * this.d[j] / (l * l));
      for (const [a, b, s] of [[i, j, 1], [6 + i, 6 + j, 1], [i, 6 + j, -1], [6 + i, j, -1]]) this.addKK(this.Af, a, this.Af, b, s * c);
    }
    if (!material) this.moved = false;
  }
  commit(): Work { const mat = 0.5 * (this.N + this.Nc) * (this.l - this.lc); this.lc = this.l; this.Nc = this.N; this.fc.set(this.fg); this.ls = this.core.ls; return { mat, geo: 0, load: 0 }; }
  revert(): void { this.N = this.Nc; this.moved = true; }
  override stored(): number { return this.ls > 0 ? this.Nc * this.Nc * this.L0 / (2 * this.EA) : 0; }
  ends(): ElementState {
    const q = new Array<number>(12).fill(0), feq = this.core.lineFeq(this.e), fl = tMatVec(this.core.sys.kin[this.e].Tg, feq); q[0] = -this.Nc; q[6] = this.Nc;
    for (let i = 0; i < 12; i++) q[i] -= feq[i];
    return { q, f: Array.from(this.fc, (x, i) => x - fl[i]) };
  }
}

// ---- the model as a system of nonlinear equations ------------------------------------------------
interface LoadGroup { P: Float64Array; cl: CaseLoads }
interface Snapshot { x: Float64Array; s: number[]; own: Map<number, ElementState>; axial: Float64Array | null }

class Core {
  readonly sys: FESystem; readonly els: El[] = []; readonly fibers: { el: FiberEl | CorotEl; fe: FiberElement; e: number }[] = []; readonly links: LinkEl[] = []; private readonly pds: PDeltaEl[] = [];
  readonly neq: number; readonly x: Float64Array; readonly xc: Float64Array; readonly v: Float64Array; readonly fint: Float64Array; private readonly fabs: Float64Array;
  readonly Klin: SymCSC; readonly K: SymCSC; private readonly gp: Float64Array; private readonly hasGp: boolean;
  /** Factors of the load groups (0: pretension, 1: gravity, 2: pattern or dynamic load set) and of the settlements. */
  readonly s: number[] = [0, 0, 0]; ls = 0; readonly groups: LoadGroup[] = [];
  dt = 0; dvdx = 0;
  /** Weights of the equations in the norms: 1 for forces, 1/(mean member length) for moments. */
  readonly w: Float64Array; readonly geometry: 'linear' | 'pdelta' | 'corot';
  readonly work = { linear: 0, members: 0, links: 0, geo: 0, load: 0 };
  readonly conv = { steps: 0, increments: 0, cuts: 0, iterations: 0, factorizations: 0, maxIterations: 0, tol: 0, worst: 0 };
  ref = 0;
  /** Rounding error of the internal forces with large displacements: member forces come from small differences of large coordinates. */
  noise = 0;
  private readonly compile: (f: FiberSection) => CompiledSection; private readonly jointSecs = new Map<object, FiberSection>();
  /** The compiled joint section of a fiber section, with its depth and ends. */
  joint(f: FiberSection): { sec: CompiledSection; depth: number; ends: [boolean, boolean] } | null {
    const j = f.joint; if (!j || !(j.ends[0] || j.ends[1])) return null;
    if (!(j.depth > 0)) throw new ModelError('The depth of a joint with bar slip must be positive.');
    let s = this.jointSecs.get(j); if (!s) this.jointSecs.set(j, s = { name: `${f.name}, joint`, fibers: j.fibers, mats: j.mats, nip: 3 });
    return { sec: this.compile(s), depth: j.depth, ends: j.ends };
  }
  constructor(readonly model: FEModel, readonly opt: NLOptions, readonly cancelled?: () => boolean) {
    this.geometry = opt.geometry ?? 'pdelta';
    const sys = this.sys = new FESystem(model, cancelled, this.geometry !== 'linear', true), nb = sys.nb;
    this.neq = sys.neq; this.x = new Float64Array(this.neq); this.xc = new Float64Array(this.neq); this.v = new Float64Array(this.neq); this.fint = new Float64Array(this.neq); this.fabs = new Float64Array(this.neq);
    const compiled = new Map<FiberSection, CompiledSection>(), byText = new Map<string, CompiledSection>(), own = new Set<number>(), corot = this.geometry === 'corot';
    const section = this.compile = (f: FiberSection): CompiledSection => {
      let c = compiled.get(f); if (c) return c;
      const key = JSON.stringify([f.fibers, f.mats]); c = byText.get(key);
      if (!c) { try { c = new CompiledSection(f); } catch (x) { throw new ModelError((x as Error).message); } byText.set(key, c); }
      compiled.set(f, c); return c;
    };
    let hinges = 0, linearFrames = 0;
    model.beams.forEach((b, e) => {
      if (b.hinge) hinges++;
      if (b.type === 'beam' && b.fiber) {
        if (b.pre) throw new ModelError(`Element "${b.id}" has a fiber section and a pretension force. That combination is not supported.`);
        if (!(b.fiber.nip >= 3 && b.fiber.nip <= 10)) throw new ModelError(`Element "${b.id}": the number of integration points must lie between 3 and 10.`);
        const sec = section(b.fiber), el = corot ? new CorotEl(this, e, sec) : new FiberEl(this, e, sec); this.els.push(el); this.fibers.push({ el, fe: el.fe!, e }); own.add(e);
      } else if (corot) {
        if (b.type !== 'beam') { this.els.push(new CorotBar(this, e)); own.add(e); }
        else if (b.rel.some((r, i) => r && i % 6 < 3)) linearFrames++;
        else { this.els.push(new CorotEl(this, e, null)); own.add(e); }
      } else {
        if (b.type === 'tension' || b.type === 'compression' || b.type === 'cable') { this.els.push(new BarEl(this, e)); own.add(e); }
        else if (this.geometry === 'pdelta') { const p = new PDeltaEl(this, e); this.els.push(p); this.pds.push(p); }
      }
    });
    const nl0 = nb + sys.ns + (model.springs ?? []).length;
    (model.links ?? []).forEach((_, i) => { const l = new LinkEl(this, nl0 + i, i); this.els.push(l); this.links.push(l); own.add(nl0 + i); });
    if (hinges) sys.messages.push(`${hinges} element(s) carry plastic hinge properties. Those are used by the Pushover Analysis only; here an element yields only when it has a fiber section.`);
    if (linearFrames) sys.notes.push(`${linearFrames} frame member(s) with released translations are kept geometrically linear.`);
    if (sys.ns && this.geometry !== 'linear') sys.notes.push('Shell elements are linear: their membrane forces cause no P-Δ effect here.');
    if (model.diaphragms?.length && corot) sys.notes.push('Rigid diaphragms follow small rotations about Z in this analysis.');
    this.Klin = sys.assemble(e => (own.has(e) ? null : sys.Ke[e]));
    for (let i = 0; i < sys.spring.length; i++) if (sys.spring[i] > 0) { if (sys.eq[i] >= 0) this.Klin.add(sys.eq[i], sys.eq[i], sys.spring[i]); else if (sys.fixed[i] === 3) sys.addTo(this.Klin, [i], [[sys.spring[i]]]); }
    this.K = this.Klin.like();
    const g = new Float64Array(6 * sys.nn); let any = false;
    if (sys.presc.some(p => p !== 0)) for (let e = 0; e < sys.elNodes.length; e++) {
      if (own.has(e)) continue;
      const dofs = sys.elementDofs(e), K = sys.Ke[e];
      dofs.forEach((dj, j) => { const u = sys.presc[dj]; if (u !== 0 && sys.fixed[dj] === 1) { any = true; dofs.forEach((di, i) => { g[di] += K[i][j] * u; }); } });
    }
    this.gp = sys.gather(g); this.hasGp = any;
    let L = 0; for (const k of sys.kin) L += k.L; L = sys.kin.length ? L / sys.kin.length : 1;
    this.w = new Float64Array(this.neq).fill(1); for (let i = 0; i < sys.eq.length; i++) if (sys.eq[i] >= 0 && i % 6 > 2) this.w[sys.eq[i]] = 1 / L;
    if (corot) { let k = 0, c = 0; model.beams.forEach((b, e) => { k = Math.max(k, model.materials[b.mat].E * model.sections[b.sec].A / sys.kin[e].L); }); for (const q of model.nodes) c = Math.max(c, Math.abs(q)); this.noise = 4 * 2.2e-16 * k * c * Math.sqrt(this.neq); }
    this.conv.tol = opt.tol ?? 1e-7;
  }
  get settles(): boolean { return this.sys.presc.some(p => p !== 0); }
  get pretensioned(): boolean { return this.model.beams.some((_, e) => this.sys.effPre(e) !== 0); }

  /** Factors of the load cases for a case or combination name; '' gives no load. */
  factors(name: string | undefined, what: string): number[] {
    const m = this.model, n = (name ?? '').trim(); if (!n) return m.cases.map(() => 0);
    const lc = m.cases.indexOf(n), c = m.combos.find(q => q.name === n);
    if (lc < 0 && !c) throw new ModelError(`There is no load case or combination named "${n}" for ${what}. Available: ${[...m.cases, ...m.combos.map(q => q.name)].join(', ') || 'none'}.`);
    return lc >= 0 ? m.cases.map((_, i) => (i === lc ? 1 : 0)) : c!.factors;
  }
  /** Add a load group from load case factors (`pre`: with the pretension of elastic members). */
  addGroup(factors: number[], pre: boolean): void {
    const { sys, model: m } = this, g = this.groups.length, cl = sys.combine(sys.buildLoads(false), factors);
    const shift = (e: number, f: number[], c: number) => { const q = tMatVec(sys.B[e], f), dofs = sys.elementDofs(e); for (let i = 0; i < 12; i++) { cl.F[dofs[i]] += c * q[i]; cl.feq[12 * e + i] += c * f[i]; } };
    const temp = (e: number): number[] => { const t = [0, 0, 0]; for (const l of m.loads) if (l.t === 'temp' && l.el === e && factors[l.lc]) { t[0] += factors[l.lc] * l.dT; t[1] += factors[l.lc] * l.gy; t[2] += factors[l.lc] * l.gz; } return t; };
    if (pre) m.beams.forEach((b, e) => { const p = sys.effPre(e), one = b.type === 'tension' || b.type === 'compression' || b.type === 'cable' || (this.geometry === 'corot' && b.type !== 'beam'); if (p !== 0 && !one) shift(e, [p, 0, 0, 0, 0, 0, -p, 0, 0, 0, 0, 0], 1); });
    for (const { el, fe, e } of this.fibers) {
      const L = fe.L, w = cl.w.subarray(6 * e, 6 * e + 6), al = m.materials[m.beams[e].mat].alpha, [dT, gy, gz] = temp(e), sp = new Float64Array(3 * fe.nip);
      const r = [...[0, 1, 2].map(i => L * (2 * w[i] + w[3 + i]) / 6), ...[0, 1, 2].map(i => L * (w[i] + 2 * w[3 + i]) / 6)];
      for (let k = 0; k < fe.nip; k++) {
        const x = fe.xi[k] * L, i0 = w[0] * x + (w[3] - w[0]) * x * x / (2 * L), i1 = (d: number) => w[d] * x * x / 2 + (w[3 + d] - w[d]) * x ** 3 / (6 * L);
        sp[3 * k] = r[0] - i0; sp[3 * k + 1] = r[2] * x - i1(2); sp[3 * k + 2] = -r[1] * x + i1(1);
      }
      // Free thermal deformation: ε = α (ΔT + gz z + gy y), so κy = α gz and κz = −α gy.
      const ky = al * gz, kz = -al * gy, vth = Float64Array.from([al * dT * L, -kz * L / 2, kz * L / 2, -ky * L / 2, ky * L / 2, 0]);
      el.loads.push({ sp, r, vth });
      shift(e, Array.from(cl.feq.subarray(12 * e, 12 * e + 12)), -1); shift(e, [r[0], r[1], r[2], 0, 0, 0, r[3], r[4], r[5], 0, 0, 0], 1);
    }
    for (const el of this.els) {
      if (el instanceof BarEl || el instanceof CorotBar) {
        const b = m.beams[el.e], mat = m.materials[b.mat], [dT] = temp(el.e), N = -mat.E * m.sections[b.sec].A * mat.alpha * dT;
        el.N0.push(N); if (N !== 0) shift(el.e, [N, 0, 0, 0, 0, 0, -N, 0, 0, 0, 0, 0], -1);
      } else if (el instanceof PDeltaEl) el.N0.push((cl.feq[12 * el.e] - cl.feq[12 * el.e + 6]) / 2);
    }
    this.groups[g] = { P: sys.gather(cl.F), cl };
  }
  lineFeq(e: number): number[] { const out = new Array<number>(12).fill(0); this.groups.forEach((g, k) => { const s = this.s[k]; if (s !== 0) for (let i = 0; i < 12; i++) out[i] += s * g.cl.feq[12 * e + i]; }); return out; }
  /** Sum of the load groups with their current factors. */
  external(out: Float64Array): void { out.fill(0); this.groups.forEach((g, k) => { const s = this.s[k]; if (s !== 0) for (let i = 0; i < out.length; i++) out[i] += s * g.P[i]; }); }

  /** Resisting forces at the trial displacements x (and velocities v). False when an element found no equilibrium. */
  evaluate(): boolean {
    const { fint, fabs, x } = this; this.Klin.mul(x, fint);
    if (this.hasGp) for (let i = 0; i < fint.length; i++) fint[i] += this.ls * this.gp[i];
    for (let i = 0; i < fint.length; i++) fabs[i] = Math.abs(fint[i]);
    for (const el of this.els) {
      if (!el.update()) return false;
      const { eqs, f } = el; for (let i = 0; i < eqs.length; i++) { fint[eqs[i]] += f[i]; fabs[eqs[i]] += Math.abs(f[i]); }
    }
    return true;
  }
  norm(a: Float64Array): number { let s = 0; const w = this.w; for (let i = 0; i < a.length; i++) { const q = a[i] * w[i]; s += q * q; } return Math.sqrt(s); }
  level(): number { return this.norm(this.fabs); }
  changed(): boolean { for (const el of this.els) if (el.changed()) return true; return false; }
  /** Tangent (or, with `material`, the stiffness for Rayleigh damping: no links, no geometric part) into M. */
  tangent(M: SymCSC, material = false): SymCSC {
    const val = M.val; val.set(this.Klin.val);
    for (const el of this.els) {
      if (material && (el.isLink || el instanceof PDeltaEl)) continue;
      el.form(material);
      const { pos, K } = el; for (let i = 0; i < pos.length; i++) { const p = pos[i]; if (p >= 0) val[p] += K[i]; }
    }
    return M;
  }
  commit(): void {
    const w = this.work; let lin = 0;
    const a = this.Klin.mul(this.x), b = this.Klin.mul(this.xc); for (let i = 0; i < a.length; i++) lin += (0.5 * (a[i] + b[i]) + (this.hasGp ? this.ls * this.gp[i] : 0)) * (this.x[i] - this.xc[i]);
    w.linear += lin;
    for (const el of this.els) { const q = el.commit(); w.geo += q.geo; w.load += q.load; if (el.isLink) w.links += q.mat; else w.members += q.mat; }
    this.xc.set(this.x);
  }
  revert(): void { this.x.set(this.xc); for (const el of this.els) el.revert(); }
  stored(): { members: number; links: number } { let members = 0, links = 0; for (const el of this.els) { if (el.isLink) links += el.stored(); else members += el.stored(); } return { members, links }; }

  snapshot(): Snapshot {
    const own = new Map<number, ElementState>(); let axial: Float64Array | null = null;
    for (const el of this.els) { const q = el.ends(); if (q) own.set(el.e, q); }
    if (this.pds.length) { axial = new Float64Array(this.sys.nb); for (const p of this.pds) axial[p.e] = p.axial; }
    return { x: Float64Array.from(this.xc), s: [...this.s], own, axial };
  }
  recover(name: string, sn: Snapshot, iterations = 1): CaseResult {
    const sys = this.sys, cl = sys.combine(this.groups.map(g => g.cl), sn.s), Q = sys.nodeAxes;
    const nl = (e: number): ElementState | null => {
      const o = sn.own.get(e); if (!o) return null;
      if (!sys.elNodes[e].some(n => Q.has(n))) return o;
      const f = Array.from(o.f); sys.elNodes[e].forEach((n, a) => { const X = Q.get(n); if (X) for (const k of [6 * a, 6 * a + 3]) { const v = [f[k], f[k + 1], f[k + 2]]; for (let i = 0; i < 3; i++) f[k + i] = X[3 * i] * v[0] + X[3 * i + 1] * v[1] + X[3 * i + 2] * v[2]; } });
      return { q: o.q, f };
    };
    return sys.recover(name, sys.expand(sn.x), cl, { nl, iterations, ...(sn.axial ? { axial: sn.axial } : {}) });
  }
}

// ---- Newton iteration -----------------------------------------------------------------------------
interface Problem {
  /** Residual for the current trial state into r; returns the force level for the relative tolerance, or NaN when an element failed. */
  residual(r: Float64Array): number;
  matrix(): SymCSC;
  /** The matrix must be formed again (another time step); it is out of date in a term outside the elements (damping); start each step with the old factors. */
  dirty: boolean; stale?: boolean; lazy?: boolean;
  /** Displacement control: load vector, control row and the displacement still to go. */
  control?: { P: Float64Array; c: { q: number; c: number }[]; stiff: number; gap(): number; add(dl: number): void };
}
class Newton {
  private fac: Factor | null = null; private readonly r: Float64Array; private readonly r2: Float64Array; private readonly x0: Float64Array; private dxp: Float64Array | null = null;
  constructor(readonly core: Core) { this.r = new Float64Array(core.neq); this.r2 = new Float64Array(core.neq); this.x0 = new Float64Array(core.neq); }
  release(): void { this.fac?.dispose?.(); this.fac = null; this.dxp = null; }
  /** Negative pivots of the last factorization: a hint that the equilibrium may be unstable. */
  negative = 0;
  private refactor(p: Problem): void {
    this.release();
    const sys = this.core.sys, f = factorize(p.matrix(), { cancelled: this.core.cancelled, regularize: true });
    sys.stats.nnzL = f.nnzL; sys.stats.kernel = f.kernel ?? ''; if (solverKernel.fallbackNote && !sys.notes.includes(solverKernel.fallbackNote)) sys.notes.push(solverKernel.fallbackNote);
    this.fac = f; this.negative = f.negativePivots; p.dirty = false; p.stale = false; this.core.conv.factorizations++;
    if (p.control) this.dxp = this.fac.solve(p.control.P);
  }
  /** Iterates to equilibrium; true when converged. The caller commits or reverts. */
  run(p: Problem): boolean {
    const { core, r, r2, x0 } = this, conv = core.conv, tol = conv.tol, maxIt = core.opt.maxIter ?? 30;
    let lev = p.residual(r); if (Number.isNaN(lev)) return false;
    // Force level: the larger of the start and the current state (at the solution of a pure settlement all forces may balance out).
    const lev0 = lev; let e = core.norm(r), ratio = 1, first = true;
    for (let it = 0; it < maxIt; it++) {
      if (core.cancelled?.()) throw new Error('Analysis cancelled');
      const ref = Math.max(core.ref, lev0, lev), gap = p.control ? p.control.gap() : 0;
      if ((!first || e === 0) && gap === 0 && e <= Math.max(tol * ref, core.noise)) { core.ref = ref; conv.maxIterations = Math.max(conv.maxIterations, it); if (ref > 0) conv.worst = Math.max(conv.worst, e / ref); return true; }
      if (!this.fac || p.dirty || ((first ? !p.lazy : ratio > 0.1) && (p.stale || core.changed()))) this.refactor(p);
      conv.iterations++;
      let dx: Float64Array;
      if (p.control) {
        // K dx = r + P dλ, c·dx = gap, with stiff·c cᵀ added on both sides.
        for (const c of p.control.c) r[c.q] += p.control.stiff * c.c * gap;
        dx = this.fac!.solve(r);
        let ca = 0, cb = 0; for (const c of p.control.c) { ca += c.c * dx[c.q]; cb += c.c * this.dxp![c.q]; }
        if (!(Math.abs(cb) > 1e-300)) return false;
        const dl = (gap - ca) / cb; for (let i = 0; i < dx.length; i++) dx[i] += dl * this.dxp![i];
        p.control.add(dl);
      } else dx = this.fac!.solve(r);
      x0.set(core.x); let ok = true;
      for (let i = 0; i < dx.length; i++) { const q = x0[i] + dx[i]; if (!Number.isFinite(q)) { ok = false; break; } core.x[i] = q; }
      if (!ok) return false;
      lev = p.residual(r); let en = Number.isNaN(lev) ? Infinity : core.norm(r);
      // Shorten the step when it makes the unbalance much larger (not on the first iteration, where that is normal on yielding).
      if (!p.control && !first && en > 1.5 * e) {
        let best = en, bs = 1;
        for (const s of [0.5, 0.25, 0.1]) {
          for (let i = 0; i < dx.length; i++) core.x[i] = x0[i] + s * dx[i];
          const l2 = p.residual(r2), e2 = Number.isNaN(l2) ? Infinity : core.norm(r2);
          if (e2 < best) { best = e2; bs = s; }
          if (e2 < e) break;
        }
        for (let i = 0; i < dx.length; i++) core.x[i] = x0[i] + bs * dx[i];
        lev = p.residual(r); en = Number.isNaN(lev) ? Infinity : core.norm(r);
      }
      if (!Number.isFinite(en)) return false;
      if (en > 1e6 * Math.max(ref, 1e-300) && it > 5) return false;
      ratio = e > 0 ? en / e : 1; e = en; first = false;
    }
    return false;
  }
  /**
   * Follows the unbalanced force to another state of equilibrium, for when a softening part cannot hold the loads and snaps
   * through. M is a stiffness matrix of a stable state. Each move is M⁻¹ times the unbalance, longer while the unbalance keeps
   * its direction and shorter when it turns round, which means that equilibrium lies in between; Newton's method then finds it.
   */
  settle(p: Problem, M: SymCSC): boolean {
    const { core, r, r2, x0 } = this, ctl = p.control!, f = factorize(M, { cancelled: core.cancelled }), dP = f.solve(ctl.P), x1 = new Float64Array(core.neq), d = new Float64Array(core.neq);
    const row = (x: Float64Array) => ctl.c.reduce((s, c) => s + c.c * x[c.q], 0); let m = 1, moved = 0, last = 0;
    // Movement at the held displacement: the control row has the displacement still to go on its right-hand side.
    const direction = (): boolean => { if (Number.isNaN(p.residual(r2))) return false; for (const c of ctl.c) r2[c.q] += ctl.stiff * c.c * ctl.gap(); const y = f.solve(r2), l = (ctl.gap() - row(y)) / row(dP); for (let i = 0; i < y.length; i++) d[i] = y[i] + l * dP[i]; moved = l; return true; };
    try {
      if (!direction()) return false;
      for (let it = 0; it < 400; it++) {
        if (core.cancelled?.()) throw new Error('Analysis cancelled');
        x1.set(core.x); const old = Float64Array.from(d), dl = moved, step = it === 0 ? 1 : m;
        for (let i = 0; i < d.length; i++) core.x[i] = x1[i] + step * old[i]; ctl.add(step * dl); core.conv.iterations++;
        const fine = direction(); let along = 0; if (fine) for (let i = 0; i < d.length; i++) along += d[i] * old[i];
        if (!fine) { core.x.set(x1); ctl.add(-step * dl); d.set(old); moved = dl; m = step / 4; if (m < 1e-3) return false; continue; }
        if (along > 0) { m = 1.6 * step; last++; if (it === 0 || last < 3) continue; if (last % 8) continue; } else { m = step / 4; last = 0; }
        // Newton's method from here; back to this point if it fails.
        x0.set(core.x); const keep = Float64Array.from(core.x); let sum = 0; const add = ctl.add, q: Problem = { ...p, dirty: true, control: { ...ctl, add: l => { sum += l; add(l); } } };
        this.release(); if (this.run(q)) { p.dirty = false; return true; }
        this.release(); p.dirty = true; core.x.set(keep); add(-sum); if (!direction()) return false;
      }
      return false;
    } finally { f.dispose?.(); }
  }
}

// ---- recording -------------------------------------------------------------------------------------
class Recorder {
  readonly t: number[] = []; readonly nodes: NLInfo['nodes']; readonly links: NLLinkHistory[]; private readonly secs: { k: number; ip: number; peak: number; s: number[][] }[] = [];
  readonly energy: NLEnergy = { input: [], kinetic: [], damping: [], members: [], links: [], strain: [], error: [] };
  constructor(readonly core: Core, monitors: number[]) {
    const m = core.model, seen = new Set<number>(); this.nodes = [];
    for (const n of monitors) if (!seen.has(n) && n >= 0 && n < nodeCount(m)) { seen.add(n); const p = nodeXYZ(m, n); this.nodes.push({ label: `node at (${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}, ${+p.z.toFixed(3)})`, node: n, u: [[], [], []] }); }
    for (const d of m.diaphragms ?? []) this.nodes.push({ label: d.name, node: d.master, u: [[], [], []] });
    this.links = core.links.slice(0, 60).map(l => { const dirs = [0, 1, 2, 3, 4, 5].filter(i => l.link.laws[i]); return { id: l.link.id, index: l.index, dirs, d: dirs.map(() => []), f: dirs.map(() => []) }; });
    if (core.links.length > 60) core.sys.notes.push(`Force–deformation loops are stored for the first 60 of ${core.links.length} links.`);
    const all = core.fibers.reduce((a, f) => a + f.fe.main, 0) <= 120;
    core.fibers.forEach((f, k) => { for (let i = 0; i < f.fe.main; i++) if (all || i === 0 || i === f.fe.main - 1) if (this.secs.length < 1500) this.secs.push({ k, ip: i, peak: 0, s: [[], [], [], [], [], []] }); });
  }
  /** Points that keep the stored histories below about 60 MB. */
  get capacity(): number { return Math.max(300, Math.min(4000, Math.floor(7e6 / (6 * this.secs.length + 12 * this.links.length + 1)))); }
  record(t: number): void {
    const { core } = this, u = core.sys.expand(core.xc); core.sys.toGlobalAxes(u); this.t.push(t);
    for (const n of this.nodes) for (let d = 0; d < 3; d++) n.u[d].push(u[6 * n.node + d]);
    this.links.forEach((h, i) => { const l = core.links[i].link; h.dirs.forEach((d, j) => { h.d[j].push(l.dc[d]); h.f[j].push(l.fc[d]); }); });
    for (const q of this.secs) { const fe = core.fibers[q.k].fe, o = 3 * q.ip; q.s[0].push(fe.ec[o]); q.s[1].push(fe.ec[o + 1]); q.s[2].push(fe.ec[o + 2]); q.s[3].push(fe.sc[o]); q.s[4].push(fe.sc[o + 1]); q.s[5].push(fe.sc[o + 2]); }
  }
  /** Strain demands and softening, at every step (recorded or not): at the end of a cyclic or dynamic analysis a damaged section is often unloaded and no longer looks soft. */
  soft = false;
  track(): void { this.soft ||= this.core.fibers.some(f => f.fe.softening()); for (const q of this.secs) { const d = this.core.fibers[q.k].fe.demand(q.ip); if (d > q.peak) q.peak = d; } }
  sections(n: number): NLSectionHistory[] {
    return [...this.secs].sort((a, b) => b.peak - a.peak).slice(0, n).map(q => { const f = this.core.fibers[q.k]; return { id: this.core.model.beams[f.e].id, e: f.e, ip: q.ip, x: f.fe.xi[q.ip] * f.fe.L, demand: q.peak, e0: q.s[0], ky: q.s[1], kz: q.s[2], N: q.s[3], My: q.s[4], Mz: q.s[5] }; });
  }
  maxDemand(): number { return this.secs.reduce((m, q) => Math.max(m, q.peak), 0); }
}
const GEO = { linear: 'small displacements', pdelta: 'P-Δ', corot: 'large displacements (co-rotational)' };

/** Smallest part of a step that is tried before the analysis gives up: 2^−CUTS. */
const CUTS = 12;
/**
 * Moves a load parameter from 0 to 1 in n equal steps, with smaller ones where Newton's method fails.
 * Returns the last value reached.
 */
function ramp(core: Core, nw: Newton, n: number, set: (f: number) => void, constant: Float64Array | null, done?: (f: number) => void): number {
  const P = new Float64Array(core.neq);
  const p: Problem = {
    dirty: false, matrix: () => core.tangent(core.K),
    residual: r => { if (!core.evaluate()) return NaN; core.external(P); for (let i = 0; i < r.length; i++) r[i] = P[i] + (constant ? constant[i] : 0) - core.fint[i]; return Math.max(core.norm(P), core.level()); },
  };
  let f = 0, h = 1 / n; core.dt = 0;
  while (f < 1 - 1e-12) {
    const g = Math.min(1, f + h); set(g); core.conv.increments++;
    if (nw.run(p)) { core.commit(); f = g; done?.(f); h = Math.min(1 / n, h * 2); }
    else { core.revert(); set(f); nw.release(); core.conv.cuts++; h /= 2; if (h < 1 / n / 2 ** CUTS) break; }
  }
  return f;
}
/** Is the converged state an unstable equilibrium: a negative pivot of its tangent? Newton's method finds such states, for example above a buckling load, without any difficulty. `hold` adds stiffness to a controlled displacement. */
function unstable(core: Core, hold?: (K: SymCSC) => void): boolean {
  const K = core.tangent(core.K); hold?.(K);
  const f = core.sys.factorRaw(K, { regularize: true }), n = f.negativePivots; f.dispose?.(); return n > 0;
}
const UNSTABLE = 'The equilibrium found there is not stable (its tangent stiffness is not positive): the loads are above a buckling load, or above what a softening part can hold. A real structure would not stay in that state, so do not use the results from there on. Run a buckling analysis to see the critical load factor.';
/** Pretension, settlements and the gravity loads. */
function gravityStage(core: Core, nw: Newton, name: string | undefined, steps: number): void {
  core.addGroup(core.model.cases.map(() => 0), true); core.addGroup(core.factors(name, 'the gravity loads'), false);
  const any = !!(name ?? '').trim() || core.settles || core.pretensioned;
  const set = (f: number) => { core.s[0] = f; core.s[1] = f; core.ls = f; };
  if (!any) { set(1); core.evaluate(); core.commit(); return; }
  const f = ramp(core, nw, Math.max(1, steps), set, null);
  if (f < 1 - 1e-12) throw new ModelError(`The gravity stage found no equilibrium beyond ${(100 * f).toFixed(1)} % of "${name || 'the settlements and pretension'}". The structure cannot carry it, or is a mechanism: check the strength of the fiber sections, the supports, and links that are open or carry no static force (dampers).`);
  if (unstable(core)) core.sys.messages.push(`Gravity stage: ${UNSTABLE}`);
  nw.release();
}
function common(core: Core, rec: Recorder, type: NLInfo['type'], stop: string, completed: boolean, t0: number, nSections: number): NLInfo {
  const E = rec.energy, big = Math.max(1e-300, ...E.input.map(Math.abs), ...E.strain.map(Math.abs)), err = E.error.reduce((m, x) => Math.max(m, Math.abs(x)), 0) / big;
  return { type, completed, stop, geometry: GEO[core.geometry], t: rec.t, nodes: rec.nodes, links: rec.links, sections: rec.sections(nSections), energy: E, convergence: { ...core.conv }, energyError: err, seconds: (now() - t0) / 1000, fiberElements: core.fibers.length, fibers: core.fibers.reduce((a, f) => a + f.fe.nip * f.fe.sec.n, 0) };
}
function remarks(core: Core, rec: Recorder): void {
  const sys = core.sys;
  sys.notes.push(NOTE);
  if (rec.soft) sys.messages.push('A fiber section softens (its moment falls with growing curvature). The deformation then concentrates in one integration point, and the result depends on the length that point stands for (its weight times the element length). Choose the element length and the number of points so that this length equals a realistic plastic hinge length.');
  if (!core.fibers.length && !core.links.length) sys.notes.push('The model has no fiber sections and no links, so only one-way members and the geometry can make the response nonlinear.');
  const d = rec.maxDemand(); if (core.fibers.length) sys.notes.push(`Largest strain in the fiber sections: ${d.toPrecision(3)} times the yield strain.`);
}

// ---- nonlinear static -----------------------------------------------------------------------------
export function solveNLStatic(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult {
  const t0 = now(), o = opt.nl ?? {}, warn = checkModel(model, opt), core = new Core(model, o, cancelled), sys = core.sys, nw = new Newton(core), nn = nodeCount(model);
  sys.messages.push(...warn);
  if ((o.geometry ?? 'pdelta') !== 'linear') refuseTendons(model, [o.gravity, o.pattern].map(x => (x ?? '').trim()));
  const { d, sg } = parseDirection(o.direction ?? 'x'), node = o.node ?? -1, byDisp = (o.control ?? 'displacement') === 'displacement';
  if (!(node >= 0 && node < nn)) throw new ModelError('Give the control node (the point whose displacement is followed).');
  const targets = (o.protocol ?? []).filter(Number.isFinite);
  if (!targets.length) throw new ModelError(byDisp ? 'Give at least one target displacement.' : 'Give at least one target load factor.');
  gravityStage(core, nw, o.gravity, o.gravitySteps ?? 10);
  // Lateral loads: a mass-based pattern that adds up to 1 N, or a load set.
  const name = (o.pattern ?? 'uniform').trim(), kind = name.toLowerCase();
  if (['uniform', 'triangular', 'mode'].includes(kind)) core.groups[2] = massPattern(core, kind, d, sg);
  else core.addGroup(core.factors(name, 'the pattern'), false);
  const P = core.groups[2].P; if (core.norm(P) === 0) throw new ModelError(`The pattern "${name}" loads no free degree of freedom.`);
  // Control displacement c·x, in the direction of the push.
  const c: { q: number; c: number }[] = [], Q = sys.nodeAxes.get(node);
  for (let j = 0; j < 3; j++) {
    const k = Q ? Q[3 * j + d] : j === d ? 1 : 0, dof = 6 * node + j; if (Math.abs(k) < 1e-14) continue;
    if (sys.terms.has(dof)) { for (const t of sys.terms.get(dof)!) if (sys.eq[t.d] >= 0) c.push({ q: sys.eq[t.d], c: sg * k * t.c }); } else if (sys.eq[dof] >= 0) c.push({ q: sys.eq[dof], c: sg * k });
  }
  if (!c.length) throw new ModelError('The control node is held by a support in the push direction. Choose a node that can move.');
  const disp = (x: Float64Array) => c.reduce((s, q) => s + q.c * x[q.q], 0), u0 = disp(core.xc);
  core.tangent(core.K); const diag = core.K.diagonal(); let stiff = 0; for (const q of c) stiff = Math.max(stiff, Math.abs(diag[q.q])); if (!(stiff > 0)) stiff = 1;
  const K0 = core.K.like(); K0.val.set(core.K.val); for (const a of c) for (const b of c) if (a.q <= b.q) K0.add(a.q, b.q, stiff * a.c * b.c);
  const V = core.groups[2].cl, unit = [0, 0, 0]; { const F = Float64Array.from(V.F); sys.toGlobalAxes(F); for (let i = 0; i < F.length; i++) if (i % 6 < 3) unit[i % 6] += F[i]; }
  const shear1 = sg * unit[d];
  const rec = new Recorder(core, [node, ...(o.monitors ?? [])]), E = rec.energy, start = { ...core.work }, st0 = core.stored();
  const lam: number[] = [], dis: number[] = [], shear: number[] = [], snaps: { sn: Snapshot; label: string }[] = [], path: number[][] = [];
  let input = 0, lambda = 0, peak = 0, stop = '', completed = false; const xp = Float64Array.from(core.xc); let lp = 0; const Pg = new Float64Array(core.neq);
  const ext = new Float64Array(core.neq); core.external(Pg);
  const nTotal = targets.reduce((a, t, i) => a + Math.abs(t - (i ? targets[i - 1] : 0)), 0);
  const step = o.step && o.step > 0 ? o.step : nTotal / 100 || 1, expected = Math.max(1, Math.ceil(nTotal / step)), stride = Math.max(1, Math.ceil(expected / Math.max(2, (o.frames ?? 200)))); let count = 0;
  const save = () => {
    // Work of the lateral and gravity loads, by the trapezoidal rule, and of the member loads inside fiber elements.
    for (let i = 0; i < xp.length; i++) { const dx = core.xc[i] - xp[i]; input += (Pg[i] + 0.5 * (lp + lambda) * P[i]) * dx; xp[i] = core.xc[i]; } lp = lambda;
    const w = core.work, st = core.stored(), dm = w.members - start.members, dl = w.links - start.links, si = st.members - st0.members, sl = st.links - st0.links;
    const inp = input + w.load - start.load, strain = w.linear - start.linear + w.geo - start.geo + si + sl;
    E.input.push(inp); E.kinetic.push(0); E.damping.push(0); E.members.push(dm - si); E.links.push(dl - sl); E.strain.push(strain); E.error.push(inp - strain - (dm - si) - (dl - sl));
    const u = disp(core.xc) - u0; lam.push(lambda); dis.push(u); shear.push(lambda * shear1); rec.record(lambda); rec.track();
    let nrm = 0; for (const q of core.xc) nrm += q * q; path.push([lambda, Math.sqrt(nrm), u]);
    if (count % stride === 0) snaps.push({ sn: core.snapshot(), label: `Step ${count}: δ = ${(1000 * u).toPrecision(4)} mm, V = ${(lambda * shear1 / 1000).toPrecision(4)} kN` });
    count++; core.conv.steps++;
    if (Math.abs(lambda) > peak) peak = Math.abs(lambda);
  };
  save(); core.conv.steps = 0;
  const setL = (l: number) => { lambda = l; core.s[2] = l; };
  nw.release();
  let goal = 0;
  const p: Problem = {
    dirty: true,
    residual: r => { if (!core.evaluate()) return NaN; core.external(ext); for (let i = 0; i < r.length; i++) r[i] = ext[i] - core.fint[i]; return Math.max(core.norm(ext), core.level()); },
    matrix: () => { core.tangent(core.K); if (byDisp) for (const a of c) for (const b of c) if (a.q <= b.q) core.K.add(a.q, b.q, stiff * a.c * b.c); return core.K; },
    ...(byDisp ? { control: { P, c, stiff, gap: () => { const g = goal + u0 - disp(core.x); return Math.abs(g) < 1e-12 * Math.max(step, Math.abs(goal)) ? 0 : g; }, add: (dl: number) => setL(lambda + dl) } } : {}),
  };
  // Under displacement control the controlled displacement is held, so a falling branch counts as stable.
  const hold = (K: SymCSC) => { if (byDisp) for (const a of c) for (const b of c) if (a.q <= b.q) K.add(a.q, b.q, stiff * a.c * b.c); }; let warned = false;
  const stability = () => { if (warned || !unstable(core, hold)) return; warned = true; sys.messages.push(`At a load factor of ${lambda.toPrecision(4)} (displacement ${(1000 * dis[dis.length - 1]).toPrecision(4)} mm) or shortly before: ${UNSTABLE}`); };
  const maxInc = Math.max(1, Math.round(opt.maxSteps ?? 20000)); let from = 0;
  // Where a softening section cannot hold the loads, no equilibrium lies next to the present state. The structure then moves on
  // under the unbalanced force, with the controlled displacement held a little further on, and the jump is reported.
  const through: number[][] = [];
  const snap = (at: number, next: number, l0: number): boolean => {
    if (through.length >= 50) return false; goal = next; core.conv.increments++;
    if (nw.settle(p, K0) && Math.abs(lambda - l0) < 0.25 * peak) { core.commit(); through.push([next, l0, lambda]); return true; }
    core.revert(); setL(l0); nw.release(); p.dirty = true; return false;
  };
  outer: for (const target of targets) {
    let at = from, h = step; const dir = Math.sign(target - from);
    while (Math.abs(target - at) > 1e-12 * Math.max(step, Math.abs(target))) {
      if (cancelled?.()) throw new Error('Analysis cancelled');
      if (core.conv.increments > maxInc) { stop = `the limit of ${maxInc} increments was reached`; break outer; }
      const next = Math.abs(target - at) <= h * (1 + 1e-9) ? target : at + dir * h, l0 = lambda; core.conv.increments++;
      goal = next; if (!byDisp) setL(next);
      if (nw.run(p)) {
        core.commit(); at = next; h = Math.min(step, 2 * h); save();
        if (!warned && nw.negative > 0) { stability(); nw.release(); }
        if (o.drop && targets.length === 1 && Math.abs(lambda) < o.drop * peak) { stop = `the load fell to ${(100 * o.drop).toFixed(0)} % of its peak`; completed = true; break outer; }
      } else {
        core.revert(); setL(l0); nw.release(); core.conv.cuts++; h /= 2;
        const on = at + dir * Math.min(step / 16, Math.abs(target - at));
        if (h < step / 2 ** CUTS && byDisp && snap(at, on, l0)) { at = on; h = step; save(); continue; }
        if (h < step / 2 ** CUTS) { stop = byDisp ? `no convergence beyond a displacement of ${(1000 * at).toPrecision(5)} mm, even with increments of ${(1000 * h).toPrecision(2)} mm` : `no equilibrium found beyond a load factor of ${at.toPrecision(6)}: a collapse or limit load, or a loss of convergence. Displacement control can follow the path further`; break outer; }
      }
    }
    from = target;
  }
  if (!stop) { stop = 'all targets were reached'; completed = true; }
  stability();
  if (through.length) sys.messages.push(`A softening section could not hold the loads and snapped through to another state of equilibrium: ${through.slice(0, 4).map(([a, l, m]) => `at ${(1000 * a).toPrecision(4)} mm the base shear went from ${(l * shear1 / 1000).toPrecision(4)} to ${(m * shear1 / 1000).toPrecision(4)} kN`).join('; ')}${through.length > 4 ? `; and ${through.length - 4} more` : ''}. The movement in between is not part of a static analysis.`);
  if (!completed && byDisp) sys.messages.push(`The analysis stopped early: ${stop}.`);
  if (snaps.length && (count - 1) % stride !== 0) snaps.push({ sn: core.snapshot(), label: `Step ${count - 1}: δ = ${(1000 * dis[dis.length - 1]).toPrecision(4)} mm, V = ${(shear[shear.length - 1] / 1000).toPrecision(4)} kN` });
  const cases = snaps.map(q => core.recover(q.label, q.sn, 1)); nw.release();
  remarks(core, rec);
  sys.notes.push(`Nonlinear static analysis, ${GEO[core.geometry]}, ${byDisp ? 'displacement' : 'load'} control: ${count - 1} converged increments, ${core.conv.cuts} repeated with smaller steps; ${stop}. Largest unbalance ${core.conv.worst.toExponential(1)} of the force level (tolerance ${core.conv.tol.toExponential(0)}).`);
  if (core.geometry !== 'linear') { const coarse = coarseWarning(model, cases, (c, e) => memberForces(model, c, e, kinOf(model, e).L / 2)); if (coarse) sys.messages.push(coarse); }
  const out = sys.finish('nonlinear', cases, [], t0, `, ${count - 1} increments, largest load ${(Math.max(...shear.map(Math.abs)) / 1000).toPrecision(4)} kN`);
  if (!completed && !byDisp) out.errors = [`The analysis stopped at a load factor of ${lambda.toPrecision(3)} before the target of ${targets[targets.length - 1]}: ${stop}. The results end there; they are partial.`];
  else if (!completed) out.incomplete = stop;
  out.path = path; out.nl = { ...common(core, rec, 'static', stop, completed, t0, o.sections ?? 12), disp: dis, shear };
  return out;
}
/** Nodal loads proportional to mass × shape in global direction d, adding up to 1 N. */
function massPattern(core: Core, kind: string, d: number, sg: number): LoadGroup {
  const { sys, model } = core, M = sys.assembleM(false), nn = nodeCount(model);
  let full = new Float64Array(6 * nn);
  if (kind === 'mode') {
    const K = core.tangent(sys.pattern.like()), f = sys.factor(K), { vectors } = subspaceIteration(K, f, M, Math.min(6, sys.neq), core.cancelled); let best = 0;
    for (const x of vectors) {
      const u = sys.expand(x); sys.toGlobalAxes(u); for (let i = 0; i < u.length; i++) if (i % 6 !== d) u[i] = 0;
      const z = reduce(sys, u), Mz = M.mul(z), r = influence(sys, d), L = dot(Mz, r), m = dot(x, M.mul(x)), eff = m > 0 ? L * L / m : 0; if (eff > best) { best = eff; full = u.map(q => q * Math.sign(L)); }
    }
  } else { const zs = model.supports.map(s => nodeXYZ(model, s.node).z), z0 = zs.length ? Math.min(...zs) : 0; for (let n = 0; n < nn; n++) full[6 * n + d] = kind === 'uniform' ? 1 : Math.max(0, nodeXYZ(model, n).z - z0); }
  const P = M.mul(reduce(sys, full)), sum = dot(P, influence(sys, d));
  if (!(sum > 0)) throw new ModelError(`The ${kind} pattern needs mass that can move in that direction: give the materials a density, add Point Masses or a mass source, or use a load case as the pattern.`);
  for (let i = 0; i < P.length; i++) P[i] *= sg / sum;
  const F = new Float64Array(6 * nn); for (let i = 0; i < F.length; i++) if (sys.eq[i] >= 0) F[i] = P[sys.eq[i]];
  return { P, cl: { F, feq: new Float64Array(12 * sys.nb), w: new Float64Array(6 * sys.nb) } };
}
/** Values of a full vector (global axes) at the equations. */
function reduce(sys: FESystem, full: Float64Array): Float64Array { const u = Float64Array.from(full), x = new Float64Array(sys.neq); sys.toSolverAxes(u); for (let i = 0; i < u.length; i++) if (sys.eq[i] >= 0) x[sys.eq[i]] = u[i]; return x; }
/** Rigid-body unit translation in global direction d. */
function influence(sys: FESystem, d: number): Float64Array { const u = new Float64Array(6 * sys.nn); for (let n = 0; n < sys.nn; n++) u[6 * n + d] = 1; return reduce(sys, u); }

// ---- nonlinear time history -------------------------------------------------------------------------
interface Rec { t: Float64Array; y: Float64Array; at: number }
const clean = (rows: number[][] | null | undefined, what: string): Rec | null => {
  if (!rows || !rows.length) return null;
  const r = rows.filter(x => x.length >= 2 && Number.isFinite(x[0]) && Number.isFinite(x[1])).sort((a, b) => a[0] - b[0]);
  if (r.length < 2) throw new ModelError(`${what} needs at least two rows of time and value.`);
  return { t: Float64Array.from(r, x => x[0]), y: Float64Array.from(r, x => x[1]), at: 1 };
};
/**
 * Linear interpolation; constant before the first and after the last row. The position moves forward with time. At a jump
 * (two rows with the same time) this is the value before it; `tiny` absorbs the rounding of t = i Δt, which can lie just after it.
 */
function valueAt(r: Rec, t: number, tiny = 0): number {
  const n = r.t.length; if (t <= r.t[0]) return r.y[0];
  let i = r.at; while (i > 1 && r.t[i - 1] >= t - tiny) i--; while (i < n && r.t[i] < t - tiny) i++;
  r.at = Math.min(i, n - 1); if (i === n) return r.y[n - 1]; if (r.t[i] <= t) return r.y[i];
  const a = r.t[i - 1], b = r.t[i]; return r.y[i - 1] + (t - a) / (b - a) * (r.y[i] - r.y[i - 1]);
}
/** Value just after time t: differs from valueAt only where two rows have the same time (a jump). */
function valueAfter(r: Rec, t: number, tiny: number): number {
  const n = r.t.length; let i = r.at; while (i > 0 && r.t[i - 1] > t + tiny) i--; while (i < n && r.t[i] <= t + tiny) i++;
  return i > 0 && Math.abs(r.t[i - 1] - t) <= tiny ? r.y[i - 1] : valueAt(r, t);
}
export function solveNLHistory(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult {
  const t0 = now(), o = opt.nl ?? {}, warn = checkModel(model, opt), core = new Core(model, o, cancelled), sys = core.sys, nw = new Newton(core), n = core.neq, nn = nodeCount(model);
  sys.messages.push(...warn);
  if ((o.geometry ?? 'pdelta') !== 'linear') refuseTendons(model, [o.gravity, o.input].map(x => (x ?? '').trim()));
  const AX = ['X', 'Y', 'Z'], ground = [0, 1, 2].map(d => clean(o.ground?.[d], `The ground motion in ${AX[d]}`)), load = (o.input ?? '').trim() ? clean(o.record, 'The record of the load set') : null;
  if ((o.input ?? '').trim() && !load) throw new ModelError('Give a record of factors for the load set (time and factor per line).');
  const recs = [...ground, load].filter((r): r is Rec => !!r);
  if (!recs.length) throw new ModelError('Give at least one ground motion, or a load set with its record.');
  const M = sys.assembleM(o.consistentMass === true); if (!M.val.some(x => x !== 0)) throw new ModelError('The model has no mass: give the materials a density, or add Point Masses or a mass source.');
  let spacing = Infinity; for (const r of recs) for (let i = 1; i < r.t.length; i++) { const q = r.t[i] - r.t[i - 1]; if (q > 1e-9) spacing = Math.min(spacing, q); }
  const tStart = Math.min(...recs.map(r => r.t[0])), dt = o.dt && o.dt > 0 ? o.dt : spacing, duration = o.duration && o.duration > 0 ? o.duration : Math.max(...recs.map(r => r.t[r.t.length - 1])) - tStart, nSteps = Math.max(1, Math.round(duration / dt));
  if (!Number.isFinite(dt)) throw new ModelError('The records have no two different times. Give a time step.');
  if (nSteps > 200000) throw new ModelError(`That is ${nSteps} time steps; use a larger time step or a shorter duration (at most 200,000 steps).`);
  const alpha = o.alpha ?? 0; if (!(alpha <= 0 && alpha >= -1 / 3 - 1e-12)) throw new ModelError('The Hilber–Hughes–Taylor parameter must lie between −1/3 and 0.');
  const gam = 0.5 - alpha, bet = (1 - alpha) ** 2 / 4, zeta = o.damping ?? 0.05; if (!(zeta >= 0 && zeta < 1)) throw new ModelError('The damping ratio must be at least 0 and below 1.');

  gravityStage(core, nw, o.gravity, o.gravitySteps ?? 10);
  if (load) core.addGroup(core.factors(o.input, 'the dynamic loads'), false);
  const R = [0, 1, 2].map(d => influence(sys, d)), Mr = [0, 1, 2].map(d => sys.gather(sys.unitInertia(d, o.consistentMass === true))), scr = new Float64Array(n);
  /** External forces at time t into P: constant and dynamic load groups, and −M r a(t) of the ground motions. */
  const external = (t: number, P: Float64Array, after = false) => {
    const val = (r: Rec) => (after ? valueAfter(r, t, 1e-9 * dt) : valueAt(r, t, 1e-9 * dt));
    if (load) core.s[2] = val(load);
    core.external(P); ground.forEach((g, d) => { if (!g) return; const a = -val(g) * model.g; if (a !== 0) { const q = Mr[d]; for (let i = 0; i < n; i++) P[i] += a * q[i]; } });
  };
  // At rest in static equilibrium with the first values of the records.
  const first = recs.some(r => valueAt(r, tStart) !== 0);
  if (first) {
    const g0 = new Float64Array(n), gf = new Float64Array(n), l0 = load ? valueAt(load, tStart) : 0; ground.forEach((g, d) => { if (g) { const a = -valueAt(g, tStart) * model.g; for (let i = 0; i < n; i++) g0[i] += a * Mr[d][i]; } });
    const f = ramp(core, nw, 10, q => { if (load) core.s[2] = q * l0; for (let i = 0; i < n; i++) gf[i] = q * g0[i]; }, gf);
    if (f < 1 - 1e-12) throw new ModelError('No static equilibrium was found with the first value of the record. Let the record start at zero.');
  }
  nw.release();

  // Rayleigh damping at two periods, by default the two modes (state after gravity) that respond most to the input.
  let Ta = o.periodA ?? 0, Tb = o.periodB ?? 0;
  if (zeta > 0 && (!(Ta > 0) || !(Tb > 0))) {
    const Pv: Float64Array[] = ground.flatMap((g, d) => (g ? [Mr[d]] : [])); if (load) Pv.push(core.groups[2].P);
    const ranked = modes(core, M).map(({ lam, phi }) => { const m = dot(phi, M.mul(phi)); return { T: 2 * Math.PI / Math.sqrt(lam), w: Pv.reduce((s, q) => s + dot(phi, q) ** 2 / m, 0) }; }).sort((a, b) => b.w - a.w);
    if (!ranked.length) throw new ModelError('No vibration mode was found for the damping. Give both damping periods.');
    if (!(Ta > 0)) Ta = ranked[0].T; if (!(Tb > 0)) Tb = (ranked[1] ?? ranked[0]).T;
  }
  const wa = zeta > 0 ? 2 * Math.PI / Ta : 0, wb = zeta > 0 ? 2 * Math.PI / Tb : 0, a0 = zeta > 0 ? 2 * zeta * wa * wb / (wa + wb) : 0, a1 = zeta > 0 ? 2 * zeta / (wa + wb) : 0;
  const Kd = sys.pattern.like(), initial = o.dampingStiffness === 'initial', varying = core.fibers.length > 0 || core.els.some(e => e instanceof BarEl || e instanceof CorotEl || e instanceof CorotBar);
  if (a1 > 0) core.tangent(Kd, true);
  let kdAt = core.conv.factorizations;

  // State at the last converged time: x (core.xc), velocity, acceleration, and the unbalance P − fint − C v.
  const vc = new Float64Array(n), ac = new Float64Array(n), a = new Float64Array(n), out0 = new Float64Array(n), fd = new Float64Array(n), fdc = new Float64Array(n), Ma = new Float64Array(n), P1 = new Float64Array(n), Pc = new Float64Array(n), Keff = sys.pattern.like(), t1 = new Float64Array(n), v = core.v;
  external(tStart, Pc); core.evaluate(); for (let i = 0; i < n; i++) out0[i] = Pc[i] - core.fint[i];
  const damp = (vel: Float64Array, f: Float64Array) => { f.fill(0); if (a0 > 0) { M.mul(vel, t1); for (let i = 0; i < n; i++) f[i] += a0 * t1[i]; } if (a1 > 0) { Kd.mul(vel, t1); for (let i = 0; i < n; i++) f[i] += a1 * t1[i]; } };
  let h = 0, b1 = 0, b2 = 0; const b3 = 1 / (2 * bet) - 1; const prob: Problem = {
    dirty: true, lazy: true,
    residual: r => {
      const x = core.x, xc = core.xc; for (let i = 0; i < n; i++) { a[i] = b1 * (x[i] - xc[i]) - b2 * vc[i] - b3 * ac[i]; v[i] = vc[i] + h * ((1 - gam) * ac[i] + gam * a[i]); }
      if (!core.evaluate()) return NaN;
      damp(v, fd); M.mul(a, Ma);
      for (let i = 0; i < n; i++) r[i] = (1 + alpha) * (P1[i] - core.fint[i] - fd[i]) - alpha * out0[i] - Ma[i];
      return Math.max(core.norm(P1), core.level(), core.norm(Ma));
    },
    matrix: () => { const g1 = gam / (bet * h), K = core.tangent(core.K).val, m = M.val, k = Kd.val, e = Keff.val, cm = b1 + (1 + alpha) * g1 * a0, ck = (1 + alpha) * g1 * a1; for (let i = 0; i < e.length; i++) e[i] = (1 + alpha) * K[i] + cm * m[i] + ck * k[i]; return Keff; },
  };
  // A jump of the load (two rows with the same time) changes the accelerations at once: M Δa = ΔP. Degrees of freedom without mass are carried by a very small part of the stiffness.
  const jumps = recs.some(r => r.t.some((x, i) => i > 0 && x === r.t[i - 1]));
  const jump = (t: number) => {
    external(t, P1, true); let any = false; for (let i = 0; i < n; i++) { t1[i] = P1[i] - Pc[i]; if (t1[i] !== 0) any = true; }
    if (!any) return;
    let k = 0, m = 0; const A = core.tangent(sys.pattern.like()), dk = A.diagonal(), dm = M.diagonal(); for (let i = 0; i < n; i++) if (dm[i] > 0) { k = Math.max(k, dk[i]); m = m ? Math.min(m, dm[i]) : dm[i]; }
    const eps = k > 0 ? 1e-10 * m / k : 0; for (let i = 0; i < A.val.length; i++) A.val[i] = M.val[i] + eps * A.val[i];
    const f = factorize(A, { regularize: true }), da = f.solve(t1); f.dispose?.();
    for (let i = 0; i < n; i++) { if (dm[i] > 0) ac[i] += da[i]; out0[i] += t1[i]; Pc[i] = P1[i]; }
    prob.dirty = true;
  };
  // Degrees of freedom whose own frequency is far above what the time step resolves.
  const light = new Uint8Array(n), dxc = new Float64Array(n); let hc = dt; { const k = core.tangent(Keff).diagonal(), m = M.diagonal(); for (let i = 0; i < n; i++) if (!(m[i] > 0.25 * dt * dt * k[i])) light[i] = 1; prob.dirty = true; }
  let input = 0, dampW = 0; const w0 = { ...core.work }, st0 = core.stored();
  /** One time step (or part of one) from ta to tb; splits itself in two when Newton's method fails. */
  const advance = (ta: number, tb: number, depth: number): boolean => {
    const hn = tb - ta; if (Math.abs(hn - h) > 1e-12 * hn) { h = hn; b1 = 1 / (bet * h * h); b2 = 1 / (bet * h); prob.dirty = true; }
    external(tb, P1); core.dt = h; core.dvdx = gam / (bet * h); core.conv.increments++;
    // First estimate: constant acceleration; without mass (or with a very stiff mode) the acceleration means nothing, so the last increment is repeated.
    for (let i = 0; i < n; i++) core.x[i] = core.xc[i] + (light[i] ? dxc[i] * h / hc : h * vc[i] + 0.5 * h * h * ac[i]);
    if (nw.run(prob)) {
      for (let i = 0; i < n; i++) { const dx = core.x[i] - core.xc[i]; dxc[i] = dx; input += 0.5 * (P1[i] + Pc[i]) * dx; dampW += 0.5 * (fd[i] + fdc[i]) * dx; }
      hc = h; core.commit(); vc.set(v); ac.set(a); fdc.set(fd); Pc.set(P1); for (let i = 0; i < n; i++) out0[i] = P1[i] - core.fint[i] - fd[i];
      if (a1 > 0 && !initial && varying && (core.conv.factorizations !== kdAt || core.changed())) { core.tangent(Kd, true); kdAt = core.conv.factorizations; prob.stale = true; }
      return true;
    }
    core.revert(); nw.release(); prob.dirty = true; core.conv.cuts++;
    if (depth >= CUTS) return false;
    const tm = (ta + tb) / 2; return advance(ta, tm, depth + 1) && advance(tm, tb, depth + 1);
  };
  const mon = (o.monitors ?? []).filter(k => k >= 0 && k < nn), dof = o.dof ?? 0, rec = new Recorder(core, mon), E = rec.energy, every = Math.max(1, Math.ceil(nSteps / (rec.capacity - 1)));
  const nFrames = Math.max(2, Math.min(Math.round(o.frames ?? 100), nSteps + 1)), frameStep = Math.max(1, Math.round(nSteps / (nFrames - 1)));
  const main = ground[0] ? 0 : ground[1] ? 1 : ground[2] ? 2 : 0, ts: number[] = [], ms: number[] = [], base: number[][] = [[], [], []], frames: { t: number; sn: Snapshot }[] = [];
  let pk = { t: tStart, value: 0, sn: null as Snapshot | null }, pv = { t: tStart, value: 0 };
  const monAt = mon.length ? 6 * mon[0] + dof : -1, Pconst = new Float64Array(n); { const s2 = core.s[2]; core.s[2] = 0; core.external(Pconst); core.s[2] = s2; }
  const save = (i: number, t: number) => {
    // Base shear: resisting forces of the structure beyond those that carry the constant loads.
    for (let d = 0; d < 3; d++) { let s = 0; const r = R[d]; for (let k = 0; k < n; k++) s += r[k] * (core.fint[k] - Pconst[k]); base[d].push(s); }
    const V = base[main][i]; let m = 0; if (monAt >= 0) { const u = sys.expand(core.xc); sys.toGlobalAxes(u); m = u[monAt]; }
    ts.push(t); ms.push(m); const q = monAt >= 0 ? m : V;
    if (!pk.sn || Math.abs(q) > Math.abs(pk.value)) pk = { t, value: q, sn: core.snapshot() };
    if (Math.abs(V) > Math.abs(pv.value)) pv = { t, value: V };
    if (i % frameStep === 0) frames.push({ t, sn: core.snapshot() });
    rec.track();
    if (i % every === 0 || i === nSteps) {
      const w = core.work, st = core.stored(), dm = w.members - w0.members, dl = w.links - w0.links, si = st.members - st0.members, sl = st.links - st0.links;
      M.mul(vc, scr); const kin = 0.5 * dot(vc, scr), inp = input + w.load - w0.load, strain = w.linear - w0.linear + w.geo - w0.geo + si + sl;
      rec.record(t); E.input.push(inp); E.kinetic.push(kin); E.damping.push(dampW); E.members.push(dm - si); E.links.push(dl - sl); E.strain.push(strain); E.error.push(inp - kin - dampW - strain - (dm - si) - (dl - sl));
    }
  };
  save(0, tStart); core.conv.steps = 0;
  let stop = 'the end of the record', completed = true;
  for (let i = 1; i <= nSteps; i++) {
    if (cancelled?.()) throw new Error('Analysis cancelled');
    const t = tStart + i * dt;
    if (jumps) jump(t - dt);
    if (!advance(t - dt, t, 0)) { completed = false; stop = `no convergence at t = ${t.toPrecision(5)} s, even with steps of ${(dt / 2 ** CUTS).toExponential(1)} s`; break; }
    core.conv.steps++; save(i, t);
  }
  nw.release();
  const cases = [core.recover(`Peak: t = ${pk.t.toPrecision(4)} s`, pk.sn!), ...frames.map(f => core.recover(`t = ${f.t.toPrecision(4)} s`, f.sn))];
  for (const c of cases) c.equilibrium = { ...c.equilibrium, error: 0, relError: 0 };           // inertia and damping forces are not loads
  if (!completed) sys.messages.push(`The analysis stopped early: ${stop}. The results end there.`);
  remarks(core, rec);
  const info = common(core, rec, 'history', stop, completed, t0, o.sections ?? 12), cv = core.conv; info.base = base;
  sys.notes.push(`${alpha === 0 ? 'Newmark average acceleration' : `Hilber–Hughes–Taylor method, α = ${alpha.toPrecision(3)}`}, Δt = ${dt.toPrecision(3)} s, ${GEO[core.geometry]}, ${o.consistentMass ? 'consistent' : 'lumped'} mass. ${zeta > 0 ? `Rayleigh damping ${(100 * zeta).toPrecision(3)} % at T = ${Ta.toPrecision(3)} s and ${Tb.toPrecision(3)} s, proportional to mass and to the ${initial ? 'initial' : 'last converged tangent'} stiffness without links.` : 'No Rayleigh damping.'} The analysis starts at rest in static equilibrium.`);
  sys.notes.push(`${cv.steps} time steps, ${cv.cuts} cuts, ${cv.iterations} iterations, ${cv.factorizations} factorizations; largest unbalance ${cv.worst.toExponential(1)} of the force level (tolerance ${cv.tol.toExponential(0)}); largest energy error ${(100 * info.energyError).toExponential(1)} %${alpha < 0 ? ' (includes the numerical dissipation of the time integration)' : ''}.`);
  if (zeta > 0 && dt > Ta / 10) sys.messages.push(`The time step (${dt.toPrecision(3)} s) is more than a tenth of the period ${Ta.toPrecision(3)} s; the response at that period loses accuracy. Use a smaller time step.`);
  if (core.geometry !== 'linear') { const coarse = coarseWarning(model, cases, (c, e) => memberForces(model, c, e, kinOf(model, e).L / 2)); if (coarse) sys.messages.push(coarse); }
  const out = sys.finish('history', cases, [], t0, `, nonlinear, ${cv.steps} steps of ${dt.toPrecision(3)} s, peak ${pk.value.toPrecision(4)} at ${pk.t.toPrecision(4)} s`);
  if (!completed) out.incomplete = stop;
  const dirs = ground.map((g, d) => (g ? AX[d] : '')).filter(x => x);
  out.history = { t: ts, monitor: ms, baseShear: base[main], frameTimes: frames.map(f => f.t), peak: { t: pk.t, value: pk.value }, peakShear: pv, dt, damping: { zeta, a0, a1, Ta, Tb }, input: [dirs.length ? 'ground acceleration (g)' : '', load ? o.input! : ''].filter(x => x).join(' and '), direction: dirs.join(', ') || 'load set' };
  out.nl = info;
  return out;
}
/** Lowest modes of the tangent after gravity. A shift keeps the factorization regular when a part is loose. */
function modes(core: Core, M: SymCSC): { lam: number; phi: Float64Array }[] {
  const sys = core.sys, K = core.tangent(sys.pattern.like()), p = Math.min(12, sys.neq);
  let shift = 0, f = sys.factorRaw(K, { regularize: true });
  if (f.zeroPivots.length || f.negativePivots) { f.dispose?.(); let k = 0, m = 0; const dk = K.diagonal(), dm = M.diagonal(); for (let i = 0; i < dk.length; i++) if (dm[i] > 0) { k += Math.abs(dk[i]); m += dm[i]; } shift = m > 0 ? 1e-4 * k / m : 1; f = sys.factorRaw(K.axpy(shift, M), { regularize: true }); }
  const { values, vectors } = subspaceIteration(shift ? K.axpy(shift, M) : K, f, M, p, core.cancelled); f.dispose?.();
  return values.map((l, i) => ({ lam: l - shift, phi: vectors[i] })).filter(q => q.lam > 1e-9 * Math.abs(values[values.length - 1]));
}
