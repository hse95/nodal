/**
 * Elastic-plastic solids: small strains, von Mises yield condition, associated flow, linear isotropic hardening.
 *
 * At every integration point the stress is returned to the yield surface along its deviator, which is exact for a step
 * with this material (radial return: M. L. Wilkins, "Calculation of elastic-plastic flow", Methods in Computational
 * Physics 3, 1964). The tangent is the derivative of that algorithm, not of the rate equations, so that Newton's method
 * keeps its speed (J. C. Simo and R. L. Taylor, "Consistent tangent operators for rate-independent elastoplasticity",
 * Comput. Methods Appl. Mech. Engng 48, 1985; J. C. Simo and T. J. R. Hughes, Computational Inelasticity, 1998, Box 3.1
 * and 3.2). With s_tr the trial deviator, q = √(3/2)|s_tr| and f = q − (σy + H p) > 0:
 *   Δp = f / (3μ + H),  s = (1 − 3μ Δp / q) s_tr,
 *   C = κ 1⊗1 + 2μ θ I_dev − 2μ θ' n⊗n,  θ = 1 − 3μ Δp / q,  θ' = 3μ / (3μ + H) − (1 − θ).
 *
 * Plastic flow keeps the volume, and an element that is asked to do so at each of its points becomes too stiff. The volume
 * change is therefore taken as one mean value in each element (T. J. R. Hughes, "Generalization of selective integration
 * procedures to anisotropic and nonlinear media", Int. J. Numer. Meth. Engng 15, 1980). Hexahedra and wedges keep their
 * incompatible modes; the internal parameters are solved for inside the element at every evaluation.
 *
 * The load grows in steps whose size follows the convergence. When no step can be made any more, or the structure has
 * become a thousand times softer than it was, the last state in equilibrium is the result and the load factor is a limit load.
 */
import type { FEModel } from './model';
import { FESystem, FEResult, CaseResult, ModelError, now } from './system';
import { checkModel } from './analysis';
import type { AnalysisOptions } from './analysis';
import { solveAll, Steps } from './parallel';
import { zeros, invert } from './beam';
import { largestStress } from './model';
import type { Mat } from './beam';
import { solidX, solidSlots, solidNodeStress, lame, pointGradients } from './solid';
import { NotConvergedError } from './multigrid';

export interface PlasticOptions {
  /** Load case or combination (empty: the only one there is). */
  loadSet?: string;
  /** Load steps for the full load (default 10). Steps get shorter where the structure softens. */
  steps?: number;
  /** Slope of the stress–strain curve after yield in a tension test, as a share of Young's modulus (0 = none). */
  hardening?: number;
  /** Largest unbalanced force over the load (default 1e-6). */
  tol?: number;
  monitor?: { node: number; dof: number };
  /** Number of states kept besides the last (default 8). */
  keep?: number;
}
export interface PlasticStep { factor: number; /** Monitored or largest displacement. */ u: number; /** Share of the volume that has yielded. */ yielded: number; peq: number; iterations: number }
export interface PlasticInfo { steps: PlasticStep[]; /** Load factor at which the first place yields, by the elastic stresses at the nodes (the surface included). */ first: number; reached: number; /** The next load that could not be carried. */ failed: number | null; limit: boolean; stop: string; monitor: { node: number; dof: number } | null }
export interface PlasticResult extends FEResult { plastic: PlasticInfo }
/** Case results of this analysis also hold the equivalent plastic strain: per place of solidSlots, and the largest per element. */
export interface PlasticCase extends CaseResult { peqN: Float64Array; peqE: Float64Array }

/** Gradients and weights of an element, the mean gradients, and the number of internal modes. */
interface Shape { nn: number; nt: number; np: number; g: Float64Array; w: Float64Array; mean: Float64Array; V: number }
function shapeOf(X: number[][]): Shape {
  const pts = pointGradients(X), nn = X.length, nt = pts[0].g.length, np = pts.length, g = new Float64Array(3 * nt * np), w = new Float64Array(np), mean = new Float64Array(3 * nt); let V = 0;
  pts.forEach((p, k) => { w[k] = p.w; V += p.w; p.g.forEach((q, a) => { for (let d = 0; d < 3; d++) { g[3 * nt * k + 3 * a + d] = q[d]; mean[3 * a + d] += p.w * q[d]; } }); });
  for (let i = 0; i < mean.length; i++) mean[i] = i < 3 * nn ? mean[i] / V : 0;               // the modes have no mean by construction
  return { nn, nt, np, g, w, mean, V };
}
interface Mate { ka: number; mu: number; sy: number; H: number; alpha: number }
/**
 * Share of the elastic stiffness that stays in the tangent in the direction of flow. Without hardening a bar that flows all
 * over has no stiffness of its own there and the equations would be singular. Only the way to the solution sees this, not the
 * balance of forces.
 */
const HAIR = 1e-4;
/** State of a point: plastic strain (6, engineering shears) and equivalent plastic strain. */
const NS = 7;
/**
 * Forces (and stiffness) of an element for displacements u (nodes, then modes) from the state `old`; the new state and the
 * stresses go to `st` and `sig`. Strains are xx, yy, zz, xy, yz, zx.
 */
function evaluate(s: Shape, m: Mate, u: Float64Array, free: number, old: Float64Array, o: number, st: Float64Array, sig: Float64Array, so: number, f: Float64Array, K: Float64Array | null): void {
  const { nt, np, g, w, mean, V } = s, { ka, mu, sy, H } = m, N = 3 * nt; f.fill(0); K?.fill(0);
  let vol = 0; for (let i = 0; i < N; i++) vol += mean[i] * u[i];
  const p = ka * (vol - 3 * free); const cv = ka * V;
  for (let k = 0; k < np; k++) {
    const G = 3 * nt * k; let xx = 0, yy = 0, zz = 0, xy = 0, yz = 0, zx = 0;
    for (let a = 0; a < nt; a++) { const x = g[G + 3 * a], y = g[G + 3 * a + 1], z = g[G + 3 * a + 2], i = u[3 * a], j = u[3 * a + 1], q = u[3 * a + 2]; xx += x * i; yy += y * j; zz += z * q; xy += y * i + x * j; yz += z * j + y * q; zx += x * q + z * i; }
    const e = (xx + yy + zz) / 3, h = o + NS * k, t = 2 * mu;
    // Trial deviator: elastic strain less the plastic strain so far (which has no volume).
    let a = t * (xx - e - old[h]), b = t * (yy - e - old[h + 1]), c = t * (zz - e - old[h + 2]), d = mu * (xy - old[h + 3]), q = mu * (yz - old[h + 4]), r = mu * (zx - old[h + 5]);
    const nrm = Math.sqrt(a * a + b * b + c * c + 2 * (d * d + q * q + r * r)), Q = Math.sqrt(1.5) * nrm, P = old[h + 6], over = Q - (sy + H * P); let th = 1, tb = 0;
    let na = 0, nb = 0, nc = 0, nd = 0, ne = 0, nf = 0;
    if (over > 0) {
      const dp = over / (3 * mu + H); th = 1 - 3 * mu * dp / Q; tb = 3 * mu / (3 * mu + H) - (1 - th); const i = 1 / nrm; na = a * i; nb = b * i; nc = c * i; nd = d * i; ne = q * i; nf = r * i;
      const l = Math.sqrt(1.5) * dp; st[h] = old[h] + l * na; st[h + 1] = old[h + 1] + l * nb; st[h + 2] = old[h + 2] + l * nc; st[h + 3] = old[h + 3] + 2 * l * nd; st[h + 4] = old[h + 4] + 2 * l * ne; st[h + 5] = old[h + 5] + 2 * l * nf; st[h + 6] = P + dp;
      a *= th; b *= th; c *= th; d *= th; q *= th; r *= th;
    } else for (let i = 0; i < NS; i++) st[h + i] = old[h + i];
    const z = so + 6 * k; sig[z] = a + p; sig[z + 1] = b + p; sig[z + 2] = c + p; sig[z + 3] = d; sig[z + 4] = q; sig[z + 5] = r;
    const W = w[k]; for (let n = 0; n < nt; n++) { const x = W * g[G + 3 * n], y = W * g[G + 3 * n + 1], v = W * g[G + 3 * n + 2]; f[3 * n] += a * x + d * y + r * v; f[3 * n + 1] += d * x + b * y + q * v; f[3 * n + 2] += r * x + q * y + c * v; }
    if (K) {
      const A = mu * th * W, B = 2 * mu * tb * (1 - HAIR) * W;
      for (let i = 0; i < nt; i++) {
        const ix = g[G + 3 * i], iy = g[G + 3 * i + 1], iz = g[G + 3 * i + 2], vx = B * (na * ix + nd * iy + nf * iz), vy = B * (nd * ix + nb * iy + ne * iz), vz = B * (nf * ix + ne * iy + nc * iz), r0 = 3 * i * N, r1 = r0 + N, r2 = r1 + N;
        for (let j = i; j < nt; j++) {
          const jx = g[G + 3 * j], jy = g[G + 3 * j + 1], jz = g[G + 3 * j + 2], dt = A * (ix * jx + iy * jy + iz * jz), c = 3 * j, l = -2 / 3 * A;
          // μθ [ (gi·gj) I + gj gi^T − 2/3 gi gj^T ] − 2μθ' (n gi)(n gj)^T
          K[r0 + c] += dt + (A + l) * ix * jx; K[r0 + c + 1] += A * jx * iy + l * ix * jy; K[r0 + c + 2] += A * jx * iz + l * ix * jz;
          K[r1 + c] += A * jy * ix + l * iy * jx; K[r1 + c + 1] += dt + (A + l) * iy * jy; K[r1 + c + 2] += A * jy * iz + l * iy * jz;
          K[r2 + c] += A * jz * ix + l * iz * jx; K[r2 + c + 1] += A * jz * iy + l * iz * jy; K[r2 + c + 2] += dt + (A + l) * iz * jz;
          if (tb !== 0) { const ux = na * jx + nd * jy + nf * jz, uy = nd * jx + nb * jy + ne * jz, uz = nf * jx + ne * jy + nc * jz; K[r0 + c] -= vx * ux; K[r0 + c + 1] -= vx * uy; K[r0 + c + 2] -= vx * uz; K[r1 + c] -= vy * ux; K[r1 + c + 1] -= vy * uy; K[r1 + c + 2] -= vy * uz; K[r2 + c] -= vz * ux; K[r2 + c + 1] -= vz * uy; K[r2 + c + 2] -= vz * uz; }
        }
      }
    }
  }
  for (let i = 0; i < 3 * s.nn; i++) f[i] += p * V * mean[i];
  if (K) { for (let i = 0; i < 3 * s.nn; i++) { const x = cv * mean[i]; if (x !== 0) for (let j = i; j < 3 * s.nn; j++) K[i * N + j] += x * mean[j]; } for (let i = 0; i < N; i++) for (let j = 0; j < i; j++) K[i * N + j] = K[j * N + i]; }
}

export function* solveSolidPlasticSteps(model: FEModel, o: PlasticOptions, cancelled?: () => boolean): Steps<PlasticResult> {
  const t0 = now(), solids = model.solids ?? []; if (!solids.length) throw new ModelError('The model has no solid elements. Elastic-Plastic Solids is for bodies of solid elements; use the plastic hinges or the fiber sections for frames.');
  for (const [n, x] of Object.entries({ 'number of load steps': o.steps ?? 10, 'hardening': o.hardening ?? 0, 'tolerance': o.tol ?? 1e-6 })) if (!Number.isFinite(x) || x < 0) throw new ModelError(`The ${n} must be a number that is not negative; it is ${x}.`);
  const warn = checkModel(model);
  const t4 = solids.filter(s => s.n.length === 4).length; if (t4) throw new ModelError(`${t4} solid element(s) are 4-node tetrahedra. They lock when they yield and carry far too much load: use 10-node tetrahedra (Mesh Solid with 10 nodes, or Quadratic) or hexahedra.`);
  const ratio = o.hardening ?? 0; if (!(ratio < 0.95)) throw new ModelError('The hardening must be less than 0.95 of Young\'s modulus.');
  const mates = model.materials.map((m, i): Mate | null => { if (!solids.some(s => s.mat === i)) return null; if (!(m.fy > 0)) throw new ModelError(`Material "${m.name}" has no yield strength. Give it a Strength.`); const l = lame(m); return { ka: l.lambda + 2 / 3 * l.mu, mu: l.mu, sy: m.fy, H: ratio > 0 ? m.E * ratio / (1 - ratio) : 0, alpha: m.alpha }; });
  const sys = new FESystem(model, cancelled); sys.messages.push(...warn);
  if (sys.unilateral.length) sys.messages.push('Tension-only, compression-only and cable members act in both directions in this analysis.');
  if (sys.nb || sys.ns || sys.nk) sys.notes.push('Line elements, shells, springs and links stay elastic in this analysis; only the solids yield.');
  const loads = sys.buildLoads(true), sets = [...model.cases.map((name, i) => ({ name, loads: loads[i] })), ...model.combos.map(c => ({ name: c.name, loads: sys.combine(loads, c.factors) }))], names = sets.map(s => s.name);
  const pick = o.loadSet ? sets.find(s => s.name === o.loadSet) : sets[model.combos.length ? model.cases.length : 0]; if (!pick) throw new ModelError(`Load case or combination "${o.loadSet}" is not in the model. Available: ${names.join(', ')}.`);
  if (!o.loadSet && (model.combos.length || model.cases.length) > 1) sys.messages.push(`Only the load set "${pick.name}" was analyzed, because plastic results of different loads cannot be added. Choose another with Load Set: ${names.join(', ')}.`);
  const Ld = pick.loads; for (let i = 0; i < Ld.F.length; i++) if (!Number.isFinite(Ld.F[i])) throw new ModelError(`Load set "${pick.name}" has a load that is not a finite number at node ${Math.floor(i / 6) + 1}.`);
  const ndof = 6 * sys.nn, shapes: (Shape | null)[] = [], cache = solids.length <= 12000, ne = solids.length, np = solids.map(s => (s.n.length === 10 ? 4 : s.n.length === 6 ? 6 : 8)), at = new Int32Array(ne + 1); for (let e = 0; e < ne; e++) at[e + 1] = at[e] + np[e];
  const shape = (e: number): Shape => shapes[e] ?? (() => { const s = shapeOf(solidX(model, solids[e])); if (cache) shapes[e] = s; return s; })();
  const volume = new Float64Array(at[ne]); let total = 0; for (let e = 0; e < ne; e++) { const s = shape(e); for (let k = 0; k < np[e]; k++) { volume[at[e] + k] = s.w[k]; total += s.w[k]; } }
  let old = new Float64Array(NS * at[ne]), cur = new Float64Array(NS * at[ne]); const sig = new Float64Array(6 * at[ne]), modes = new Map<number, { now: Float64Array; old: Float64Array }>();
  solids.forEach((s, e) => { const m = s.n.length === 8 ? 9 : s.n.length === 6 ? 3 : 0; if (m) modes.set(e, { now: new Float64Array(m), old: new Float64Array(m) }); });
  const turnedNodes = sys.nodeAxes.size > 0;
  /** Set when the inner modes of an element found no balance: the load step is then made again with a shorter step. */
  let adrift = false;
  /** Internal forces on all solver DOFs at displacements U and load factor lam, and the tangent matrix. */
  const assemble = (U: Float64Array, lam: number, want: boolean, elastic = false): { f: Float64Array; K: ReturnType<FESystem['assemble']> | null } => {
    const f = new Float64Array(ndof); let K: ReturnType<FESystem['assemble']> | null = null; adrift = false;
    const solid = (i: number, K1: boolean): Mat | null => {
      const q = solids[i], s = shape(i), n = 3 * s.nn, N = 3 * s.nt, u = new Float64Array(N), F = new Float64Array(N), T = K1 || modes.has(i) ? new Float64Array(N * N) : null, m = elastic ? { ...mates[q.mat]!, sy: Infinity } : mates[q.mat]!, free = Ld.sT ? lam * Ld.sT[i] * m.alpha : 0;
      q.n.forEach((k, a) => { const g = turnedNodes ? sys.nodeAxes.get(k) : undefined, x = U[6 * k], y = U[6 * k + 1], z = U[6 * k + 2]; for (let d = 0; d < 3; d++) u[3 * a + d] = g ? g[d] * x + g[3 + d] * y + g[6 + d] * z : d === 0 ? x : d === 1 ? y : z; });
      const inner = modes.get(i); let Ki: Mat = []; if (inner) u.set(inner.now, n);
      for (let it = 0; ; it++) {
        evaluate(s, m, u, free, old, NS * at[i], cur, sig, 6 * at[i], F, T); if (!inner) break;
        let r = 0, b = 0; for (let j = n; j < N; j++) r = Math.max(r, Math.abs(F[j])); for (let j = 0; j < n; j++) b = Math.max(b, Math.abs(F[j]));
        const k = N - n; let big = 0; for (let a = n; a < N; a++) big = Math.max(big, Math.abs(T![a * N + a])); if (!(big > 0)) big = m.mu;
        // A hair of extra stiffness: without hardening the inner modes of an element that flows everywhere have none of their own.
        Ki = invert(Array.from({ length: k }, (_, a) => Array.from({ length: k }, (_, c) => T![(n + a) * N + n + c] + (a === c ? 1e-7 * big : 0)))); if (r <= 1e-10 * b + 1e-300) break; if (it > 30) { if (r > 1e-6 * b) adrift = true; break; }
        // The inner modes make the work of the element smallest. Where it flows, that work is nearly flat and a full step can land far away, so the step ends where the work stops falling.
        const d = new Float64Array(k), u0 = u.slice(n); let g0 = 0; for (let a = 0; a < k; a++) { for (let c = 0; c < k; c++) d[a] -= Ki[a][c] * F[n + c]; g0 += F[n + a] * d[a]; }
        const slope = (z: number): number => { for (let a = 0; a < k; a++) u[n + a] = u0[a] + z * d[a]; evaluate(s, m, u, free, old, NS * at[i], cur, sig, 6 * at[i], F, null); let g = 0; for (let a = 0; a < k; a++) g += F[n + a] * d[a]; return g; };
        let lo = 0, hi = 1, gl = g0, gh = slope(1); if (g0 < 0 && gh > 0.5 * -g0) for (let c = 0; c < 20; c++) { const z = c % 3 === 2 ? (lo + hi) / 2 : lo + (hi - lo) * Math.min(0.95, Math.max(0.05, gl / (gl - gh))), g = slope(z); if (Math.abs(g) < 0.1 * -g0) { lo = hi = z; break; } if (g < 0) { lo = z; gl = g; } else { hi = z; gh = g; } }
        const z = lo === hi ? lo : gh > 0.5 * -g0 ? lo || hi : 1; for (let a = 0; a < k; a++) u[n + a] = u0[a] + z * d[a];
      }
      inner?.now.set(u.subarray(n));
      q.n.forEach((k, a) => { const g = turnedNodes ? sys.nodeAxes.get(k) : undefined, x = F[3 * a], y = F[3 * a + 1], z = F[3 * a + 2]; for (let d = 0; d < 3; d++) f[6 * k + d] += g ? g[3 * d] * x + g[3 * d + 1] * y + g[3 * d + 2] * z : d === 0 ? x : d === 1 ? y : z; });
      if (!K1) return null;
      const M: Mat = Array.from({ length: n }, (_, a) => Array.from(T!.subarray(a * N, a * N + n)));
      if (inner) { const k = N - n, R = Array.from({ length: k }, (_, a) => Array.from({ length: n }, (_, j) => { let x = 0; for (let c = 0; c < k; c++) x += Ki[a][c] * T![(n + c) * N + j]; return x; })); for (let a = 0; a < n; a++) for (let j = 0; j < n; j++) { let x = 0; for (let c = 0; c < k; c++) x += T![a * N + n + c] * R[c][j]; M[a][j] -= x; } }
      if (turnedNodes && q.n.some(k => sys.nodeAxes.has(k))) { const A = zeros(n); q.n.forEach((k, a) => { const g = sys.nodeAxes.get(k) ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) A[3 * a + r][3 * a + c] = g[3 * c + r]; }); const MA = M.map(r => Array.from({ length: n }, (_, j) => { let x = 0; const b = 3 * Math.floor(j / 3); for (let c = b; c < b + 3; c++) x += r[c] * A[c][j]; return x; })); return Array.from({ length: n }, (_, i2) => Array.from({ length: n }, (_, j) => { let x = 0; const b = 3 * Math.floor(i2 / 3); for (let c = b; c < b + 3; c++) x += A[c][i2] * MA[c][j]; return x; })); }
      return M;
    };
    const line = (e: number): void => { const dofs = sys.elementDofs(e), M = sys.Ke[e]; for (let i = 0; i < dofs.length; i++) { let s = 0; for (let j = 0; j < dofs.length; j++) s += M[i][j] * U[dofs[j]]; f[dofs[i]] += s; } };
    if (want) { K = sys.assemble(e => { if (e < sys.n3) { line(e); return sys.Ke[e]; } return solid(e - sys.n3, true); }); for (let i = 0; i < ndof; i++) if (sys.spring[i] > 0) sys.addTo(K, [i], [[sys.spring[i]]]); }
    else { for (let e = 0; e < sys.n3; e++) line(e); for (let i = 0; i < ne; i++) solid(i, false); }
    for (let i = 0; i < ndof; i++) if (sys.spring[i] > 0) f[i] += sys.spring[i] * U[i];
    return { f, K };
  };
  const dotOf = (a: ArrayLike<number>, b: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
  const norm = (a: ArrayLike<number>) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * a[i]; return Math.sqrt(s); };
  // Supports that move take their movement in proportion to the load; loads of temperature act through the free strain.
  const full = Float64Array.from(sys.presc), moved = full.some(x => x !== 0), direct = Float64Array.from(Ld.F);
  // The nodal forces of temperature are in Ld.F (they are the forces of the free strain); here they come from the stresses, so they are taken out.
  if (Ld.sT) solids.forEach((s, i) => { const f0 = mates[s.mat]!.alpha * Ld.sT![i]; if (!f0) return; const q = shape(i), m = mates[s.mat]!, F = new Float64Array(ndof > 0 ? 3 * q.nn : 0); for (let a = 0; a < 3 * q.nn; a++) F[a] = 3 * m.ka * f0 * q.V * q.mean[a]; s.n.forEach((k, a) => { const g = sys.nodeAxes.get(k); for (let d = 0; d < 3; d++) direct[6 * k + d] -= g ? g[3 * d] * F[3 * a] + g[3 * d + 1] * F[3 * a + 1] + g[3 * d + 2] * F[3 * a + 2] : F[3 * a + d]; }); });
  const expand = (x: Float64Array, lam: number): Float64Array => { for (let i = 0; i < ndof; i++) sys.presc[i] = lam * full[i]; const U = sys.expand(x); sys.presc.set(full); return U; };
  const Fr = sys.gather(direct), x = new Float64Array(sys.neq); let scale = norm(Fr);
  const mon = o.monitor && o.monitor.node >= 0 && o.monitor.node < sys.nn ? 6 * o.monitor.node + o.monitor.dof : -1, readU = (U: Float64Array) => { if (mon >= 0) return U[mon]; let m = 0; for (let i = 0; i < ndof; i += 6) m = Math.max(m, Math.hypot(U[i], U[i + 1], U[i + 2])); return m; };
  const measure = (): { yielded: number; peq: number } => { let y = 0, m = 0; for (let k = 0; k < at[ne]; k++) { const p = cur[NS * k + 6]; if (p > 1e-12) y += volume[k]; if (p > m) m = p; } return { yielded: y / total, peq: m }; };
  const tol = o.tol || 1e-6, nSteps = Math.max(1, Math.round(o.steps ?? 10)), keep = Math.max(0, Math.round(o.keep ?? 8)), steps: PlasticStep[] = [{ factor: 0, u: 0, yielded: 0, peq: 0, iterations: 0 }], cases: PlasticCase[] = [];
  const commit = (): void => { const t = old; old = cur; cur = t; cur.set(old); for (const m of modes.values()) m.old.set(m.now); }, back = (): void => { for (const m of modes.values()) m.now.set(m.old); };
  /**
   * The mean stress is one value in each element, so the average at a node of the surface is that of a place inside the body.
   * A linear function is fitted to the values at the middles of the elements around each node, and read at the node.
   */
  let around: { q: number; els: number[] }[] | null = null; const mid: number[][] = [];
  const nodePressure = (N: Float64Array, S: Float64Array): void => {
    const sl = solidSlots(model);
    if (!around) {
      const own: number[][] = Array.from({ length: sl.count }, () => []); solids.forEach((q, e) => { const X = solidX(model, q), k = q.n.length === 10 ? 4 : q.n.length; mid.push([0, 1, 2].map(d => { let x = 0; for (let a = 0; a < k; a++) x += X[a][d]; return x / k; })); sl.el[e].forEach(a => own[a].push(e)); });
      // The elements at the node and all that share a node with them.
      around = own.map((l, q) => { const set = new Set(l); for (const e of l) for (const a of sl.el[e]) for (const b of own[a]) set.add(b); return { q, els: [...set] }; });
    }
    const p = Float64Array.from({ length: ne }, (_, e) => (S[6 * e] + S[6 * e + 1] + S[6 * e + 2]) / 3);
    for (const { q, els } of around) {
      if (els.length < 5) continue; const n = sl.node[q], x0 = [model.nodes[3 * n], model.nodes[3 * n + 1], model.nodes[3 * n + 2]], A = zeros(4), b = [0, 0, 0, 0]; let h = 0, lo = Infinity, hi = -Infinity; for (const e of els) { h = Math.max(h, Math.hypot(mid[e][0] - x0[0], mid[e][1] - x0[1], mid[e][2] - x0[2])); lo = Math.min(lo, p[e]); hi = Math.max(hi, p[e]); } if (!(hi > lo)) continue;
      for (const e of els) { const f = [1, (mid[e][0] - x0[0]) / h, (mid[e][1] - x0[1]) / h, (mid[e][2] - x0[2]) / h]; for (let i = 0; i < 4; i++) { b[i] += f[i] * p[e]; for (let j = 0; j < 4; j++) A[i][j] += f[i] * f[j]; } }
      // A direction in which the elements do not spread (one layer of hexahedra) has no slope of its own.
      for (let i = 1; i < 4; i++) A[i][i] += 1e-3 * els.length; const I = invert(A), v = Math.min(hi + 0.5 * (hi - lo), Math.max(lo - 0.5 * (hi - lo), I[0][0] * b[0] + I[0][1] * b[1] + I[0][2] * b[2] + I[0][3] * b[3])), now = (N[6 * q] + N[6 * q + 1] + N[6 * q + 2]) / 3; for (let c = 0; c < 3; c++) N[6 * q + c] += v - now;
    }
  };
  /** Results at the present state, with stresses from the return algorithm. */
  const record = (name: string, lam: number, U: Float64Array, fint: Float64Array, its: number): PlasticCase => {
    const sl = solidSlots(model), solidS = new Float64Array(6 * ne), solidN = new Float64Array(6 * sl.count), peqN = new Float64Array(sl.count), peqE = new Float64Array(ne), cnt = new Uint16Array(sl.count), lin = sys.recover(name, U, { F: Ld.F.map(v => v * lam), feq: Ld.feq.map(v => v * lam), w: Ld.w.map(v => v * lam), sT: Ld.sT?.map(v => v * lam) });
    for (let e = 0; e < ne; e++) {
      const st = solidNodeStress(solids[e].n.length, sig.subarray(6 * at[e], 6 * at[e + 1])); solidS.set(st.mean, 6 * e); const one = new Float64Array(6 * np[e]); for (let k = 0; k < np[e]; k++) { one[6 * k] = old[NS * (at[e] + k) + 6]; peqE[e] = Math.max(peqE[e], one[6 * k]); } const pn = solidNodeStress(solids[e].n.length, one).nodes;
      sl.el[e].forEach((q, a) => { cnt[q]++; for (let c = 0; c < 6; c++) solidN[6 * q + c] += st.nodes[6 * a + c]; peqN[q] += pn[6 * a]; });
    }
    for (let q = 0; q < sl.count; q++) { for (let c = 0; c < 6; c++) solidN[6 * q + c] /= cnt[q]; peqN[q] = Math.max(0, peqN[q] / cnt[q]); }
    nodePressure(solidN, solidS);
    // Reactions from the internal forces of this state.
    const r = Float64Array.from(fint, (v, i) => v - lam * direct[i] - (sys.spring[i] > 0 ? sys.spring[i] * U[i] : 0)), R = new Float64Array(ndof); for (let i = 0; i < ndof; i++) if (sys.fixed[i] === 1) R[i] = r[i]; else if (sys.spring[i] > 0) R[i] = -sys.spring[i] * U[i];
    for (const c of model.couplings ?? []) for (const [i, l] of c.terms) for (const [d, k] of l) if (sys.fixed[d] === 1) R[d] += k * r[i];
    sys.toGlobalAxes(R); const applied = lin.equilibrium.applied, re = [0, 0, 0]; let big = Math.hypot(...applied); for (let i = 0; i < ndof; i++) if (i % 6 < 3) { re[i % 6] += R[i]; big = Math.max(big, Math.abs(R[i])); } const err = Math.hypot(applied[0] + re[0], applied[1] + re[1], applied[2] + re[2]);
    return { ...lin, name, reactions: R, solidS, solidN, peqN, peqE, iterations: its, equilibrium: { applied, reactions: re, error: err, relError: err / Math.max(big, 1e-300), maxResidual: 0 } };
  };
  // ---- the elastic solution gives the first yield
  let lam = 0, dl = 1 / nSteps, prev: Float64Array = new Float64Array(sys.neq), U: Float64Array = new Float64Array(ndof), first = Infinity, surface = Infinity, soft0 = 0, stop = '', failed: number | null = null, limit = false, calm = 0, lastInt: Float64Array = new Float64Array(ndof);
  const rhs = (f: Float64Array, l: number) => { const b = new Float64Array(sys.neq), g = sys.gather(f); for (let i = 0; i < sys.neq; i++) b[i] = l * Fr[i] - g[i]; return b; };
  const e0 = assemble(new Float64Array(ndof), 0, true, true), f0 = yield* sys.factorP(e0.K!);
  { // Elastic response to the full load: supports that move come in through the internal forces.
    const Ux = expand(x, 1), g = assemble(Ux, 1, false, true).f; back(); const b = rhs(g, 1), y = solveAll(f0, [b])[0], Ue = expand(y, 1); assemble(Ue, 1, false, true); scale = Math.max(scale, norm(b));
    if (!(scale > 0)) throw new ModelError(`Load set "${pick.name}" has no load that reaches the solids.`);
    let worst = 0; for (let e = 0; e < ne; e++) { const m = mates[solids[e].mat]!; for (let k = 0; k < np[e]; k++) { const z = 6 * (at[e] + k), q = Math.sqrt(0.5 * ((sig[z] - sig[z + 1]) ** 2 + (sig[z + 1] - sig[z + 2]) ** 2 + (sig[z + 2] - sig[z]) ** 2) + 3 * (sig[z + 3] ** 2 + sig[z + 4] ** 2 + sig[z + 5] ** 2)); worst = Math.max(worst, q / m.sy); } }
    // Stresses are largest at the surface, which the integration points do not reach: what is reported goes by the values at the nodes.
    { const sl = solidSlots(model), N = new Float64Array(6 * sl.count), cnt = new Uint16Array(sl.count), sy = new Float64Array(sl.count); for (let e = 0; e < ne; e++) { const v = solidNodeStress(solids[e].n.length, sig.subarray(6 * at[e], 6 * at[e + 1])).nodes; sl.el[e].forEach((q, a) => { cnt[q]++; sy[q] = mates[solids[e].mat]!.sy; for (let c = 0; c < 6; c++) N[6 * q + c] += v[6 * a + c]; }); } let w = worst; for (let q = 0; q < sl.count; q++) if (cnt[q]) { const z = 6 * q, s = N.subarray(z, z + 6); w = Math.max(w, Math.sqrt(0.5 * ((s[0] - s[1]) ** 2 + (s[1] - s[2]) ** 2 + (s[2] - s[0]) ** 2) + 3 * (s[3] ** 2 + s[4] ** 2 + s[5] ** 2)) / cnt[q] / sy[q]); } surface = w > 0 ? 1 / w : Infinity; }
    back(); cur.set(old); first = worst > 0 ? 1 / worst : Infinity; prev = y; soft0 = Math.abs(readU(Ue)); if (!(soft0 > 0)) soft0 = Math.max(1e-300, norm(Ue));
  }
  f0.dispose?.();
  let next = Math.min(1, first < 1 ? first * 0.999 : 1), guess = Float64Array.from(prev, v => v * next); const shown = new Set<number>();
  // ---- load steps
  for (let n = 0; n < 400 && lam < 1 - 1e-12; n++) {
    if (cancelled?.()) throw new Error('Analysis cancelled');
    const y = Float64Array.from(guess); let ok = false, its = 0, before = Infinity, st: { f: Float64Array; K: ReturnType<FESystem['assemble']> | null } = { f: lastInt, K: null }, Un = U;
    try {
      for (its = 1; its <= 20; its++) {
        Un = expand(y, next); st = assemble(Un, next, true); const r = rhs(st.f, next), q = norm(r) / (scale * next);
        if (!Number.isFinite(q)) break; if (q <= tol) { ok = !adrift; break; } if (its > 8 && q > 0.9 * before) break; before = q;
        const f = yield* sys.factorP(st.K!), d = f.solve(r); f.dispose?.();
        // The state in balance has the least energy. Where the first step of Newton's method goes past it, the step ends where the energy stops falling.
        let z = 1; if (q > 1e-4) {
          const g0 = -dotOf(r, d), y0 = Float64Array.from(y), slope = (a: number): number => { for (let i = 0; i < y.length; i++) y[i] = y0[i] + a * d[i]; const g = -dotOf(rhs(assemble(expand(y, next), next, false).f, next), d); return Number.isFinite(g) ? g : Infinity; };
          let lo = 0, hi = 1, gl = g0, gh = slope(1); if (g0 < 0 && gh > 0.5 * -g0) for (let c = 0; c < 8; c++) { z = gh < Infinity && c % 3 !== 2 ? lo + (hi - lo) * Math.min(0.9, Math.max(0.1, gl / (gl - gh))) : (lo + hi) / 2; const g = slope(z); if (Math.abs(g) < 0.3 * -g0) break; if (g < 0) { lo = z; gl = g; } else { hi = z; gh = g; } }
          y.set(y0);
        }
        for (let i = 0; i < y.length; i++) y[i] += z * d[i];
      }
    } catch (e) { if (!(e instanceof NotConvergedError || e instanceof ModelError)) throw e; ok = false; }
    if (!ok) { back(); cur.set(old); failed = next; calm = 0; const cut = (next - lam) / 2; if (cut < 2e-4 * Math.max(lam, 0.05) || cut < 1e-6) { limit = lam > 0; stop = lam > 0 ? 'limit' : 'start'; break; } next = lam + cut; dl = cut; guess = Float64Array.from(x); continue; }
    const was = x.slice(), l0 = lam; commit(); x.set(y); U = Un; lastInt = st.f; lam = next; const m = measure(), u = readU(U); steps.push({ factor: lam, u, ...m, iterations: its });
    const slope = (Math.abs(u - steps[steps.length - 2].u) / (lam - l0)) / soft0;
    const k = Math.floor(lam * keep + 1e-9); if (keep && lam < 1 - 1e-9 && !shown.has(k) && steps.length > 2) { shown.add(k); cases.push(record(`${pick.name} × ${+lam.toPrecision(3)}`, lam, U, lastInt, its)); }
    if (slope > 1000) { limit = true; stop = 'soft'; failed ??= null; break; }
    // A step that was too long says little about the load that can be carried: after steps that went well, longer ones are tried again.
    if (failed !== null && lam >= failed) failed = null; calm++;
    if (its <= 6 && (failed === null || calm > 1)) dl = Math.min(dl * 1.5, 2 / nSteps); else if (its > 12) dl *= 0.5;
    if (lam < first * 1.0001) dl = Math.min(1 / nSteps, Math.max(0.02, 0.2 * lam), 1 - lam || 1);
    next = lam + dl > 1 - 1e-9 ? 1 : lam + dl;
    const grow = (next - lam) / (lam - l0) * 0.9; guess = Float64Array.from(x, (v, i) => v + (steps.length > 3 ? grow : 0) * (v - was[i]));
  }
  if (stop === 'start') throw new ModelError('The analysis found no equilibrium even for a very small part of the load. Check the supports, and the yield strength against the load.');
  // The stresses of the last state in balance: those at hand may belong to a step that failed.
  if (!(lam >= 1 - 1e-9)) { back(); assemble(U, lam, false); cur.set(old); }
  const last = record(lam >= 1 - 1e-9 ? pick.name : `${pick.name} × ${+lam.toPrecision(4)}`, lam, U, lastInt, steps[steps.length - 1].iterations); cases.push(last); cases.reverse();
  const whole = lam >= 1 - 1e-9, bracket = failed !== null && failed - lam < 0.02 * lam, errors: string[] = [];
  if (!whole) { const text = limit ? `The load "${pick.name}" cannot be carried. The limit load is ${bracket ? `between ${lam.toPrecision(4)} and ${failed!.toPrecision(4)}` : `about ${lam.toPrecision(4)}`} times the load: plastic zones go through the whole section and the displacements grow without more load. The results are those at the factor ${lam.toPrecision(4)}, not at the full load.` : `The analysis stopped at the load factor ${lam.toPrecision(4)}. The results are those at that factor, not at the full load. Try more load steps.`; errors.push(text); last.of = pick.name; last.reached = lam; last.partial = `load factor ${lam.toPrecision(4)}`; }
  if (moved) sys.notes.push('Prescribed movements of supports grow together with the load.');
  sys.notes.push(surface < 1 ? `First yield at the load factor ${surface.toPrecision(4)}. ${(100 * steps[steps.length - 1].yielded).toPrecision(3)} % of the volume has yielded at the end; the largest equivalent plastic strain is ${steps[steps.length - 1].peq.toPrecision(3)}.` : `Nothing yields: the load could be ${surface.toPrecision(4)} times as large before the first point does.`);
  if (steps[steps.length - 1].peq > 0.05) sys.messages.push(`The largest plastic strain is ${(100 * steps[steps.length - 1].peq).toFixed(0)} %. The analysis assumes small strains, and the material may break before.`);
  { // Line elements stay elastic, however large their stress.
    let w = 0, id = ''; model.beams.forEach((b, e) => { const s = model.sections[b.sec], fy = model.materials[b.mat].fy; if (!(fy > 0)) return; for (const k of [0, 6]) { const q = last.beamQ.subarray(12 * e + k, 12 * e + k + 6), x = (b.type === 'beam' ? largestStress(s, q[0], q[4], q[5]) : Math.abs(q[0]) / s.A) / fy; if (x > w) { w = x; id = b.id; } } });
    if (w > 1) sys.messages.push(`Line elements stay elastic in this analysis, but the stress in "${id}" is ${w.toPrecision(3)} times its strength. The structure would carry less than this result says.`);
  }
  const out = sys.finish('nonlinear', cases, [], t0, `, ${steps.length - 1} load steps`) as PlasticResult;
  out.plastic = { steps, first: surface, reached: lam, failed, limit, stop, monitor: mon >= 0 ? o.monitor! : null }; out.path = steps.map(s => (mon >= 0 ? [s.factor, Math.abs(s.u), s.u] : [s.factor, s.u])); if (errors.length) out.errors = errors;
  return out;
}
export type { AnalysisOptions };
