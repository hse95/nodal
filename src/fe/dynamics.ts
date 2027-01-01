/**
 * Dynamic analyses: modal response spectrum analysis (SRSS or CQC) and linear time history analysis by
 * Newmark's average acceleration method with Rayleigh damping.
 *
 * Masses: the element masses (consistent by default, or lumped) and the point masses.
 * Neither analysis is a code-compliant seismic design check.
 */
import type { FEModel } from './model';
import { FESystem, FEResult, CaseResult, CaseLoads, ModelError, now } from './system';
import { SymCSC } from './sparse';
import { runSerial, Steps } from './parallel';
import { checkModel, subspaceIteration } from './analysis';
import type { AnalysisOptions } from './analysis';
import { parseDirection } from './pushover';
import { groundMotion, heldFloorForces, participatingMass } from './mass';

/** Two-period design response spectrum of ASCE 7-16 Section 11.4.6 (Sa in g). */
export function asce716Spectrum(T: number, SDS: number, SD1: number, TL: number): number {
  const T0 = 0.2 * SD1 / SDS, TS = SD1 / SDS;
  if (T < T0) return SDS * (0.4 + 0.6 * T / T0);
  if (T <= TS) return SDS;
  if (T <= TL) return SD1 / T;
  return SD1 * TL / (T * T);
}
/** Spectrum from a table of (period, Sa) rows: linear between rows, constant beyond the first and last. */
export function tableSpectrum(rows: number[][]): (T: number) => number {
  const r = rows.filter(x => x.length >= 2 && Number.isFinite(x[0]) && Number.isFinite(x[1])).sort((a, b) => a[0] - b[0]);
  if (!r.length) throw new ModelError('The spectrum table has no rows of period and spectral acceleration.');
  return (T: number) => {
    if (T <= r[0][0]) return r[0][1];
    for (let i = 1; i < r.length; i++) if (T <= r[i][0]) { const t = (T - r[i - 1][0]) / (r[i][0] - r[i - 1][0]); return r[i - 1][1] + t * (r[i][1] - r[i - 1][1]); }
    return r[r.length - 1][1];
  };
}
/** CQC correlation coefficient for two modes with the same damping ratio (Der Kiureghian 1981). */
export function cqcRho(wi: number, wj: number, zeta: number): number {
  const b = wj / wi, z2 = zeta * zeta;
  return 8 * z2 * (1 + b) * b ** 1.5 / ((1 - b * b) ** 2 + 4 * z2 * b * (1 + b) ** 2);
}

export interface SpectrumMode { T: number; gamma: number; mEff: number; ratio: number; cumRatio: number; Sa: number; baseShear: number }
export interface SpectrumInfo { direction: string; combination: 'SRSS' | 'CQC'; damping: number; totalMass: number; baseShear: number; modes: SpectrumMode[]; spectrum: string }
export interface HistoryInfo {
  t: number[]; monitor: number[]; baseShear: number[]; frameTimes: number[];
  peak: { t: number; value: number }; peakShear: { t: number; value: number };
  dt: number; damping: { zeta: number; a0: number; a1: number; Ta: number; Tb: number }; input: string; direction: string;
}

const dot = (a: Float64Array, b: Float64Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const zeroLoads = (sys: FESystem): CaseLoads => ({ F: new Float64Array(6 * sys.nn), feq: new Float64Array(12 * sys.nb), w: new Float64Array(6 * sys.nb) });
const hasMass = (M: SymCSC) => { for (let i = 0; i < M.val.length; i++) if (M.val[i] !== 0) return true; return false; };

// ---- response spectrum -------------------------------------------------------------------
export const solveSpectrum = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveSpectrumSteps(model, opt, cancelled));
export function* solveSpectrumSteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), warn = checkModel(model, opt), sys = new FESystem(model, cancelled);
  sys.messages.push(...warn);
  const { d, sg } = parseDirection(opt.direction ?? 'x');
  const comb = (opt.combination ?? 'CQC').toUpperCase() === 'SRSS' ? 'SRSS' : 'CQC', zeta = opt.damping ?? 0.05, scale = opt.scale ?? 1, g = model.g;
  sys.presc.fill(0);       // settlements of supports are not part of the dynamic response
  let spec: (T: number) => number, specName: string;
  if (opt.table && opt.table.length) { spec = tableSpectrum(opt.table); specName = `table of ${opt.table.length} points`; }
  else {
    const SDS = opt.SDS ?? 0, SD1 = opt.SD1 ?? 0, TL = opt.TL ?? 8;
    if (!(SDS > 0 && SD1 > 0 && TL > 0)) throw new ModelError('Give SDS, SD1 and TL (all positive), or a spectrum table.');
    spec = T => asce716Spectrum(T, SDS, SD1, TL); specName = `ASCE 7-16 two-period spectrum, SDS = ${SDS} g, SD1 = ${SD1} g, TL = ${TL} s`;
  }
  const K = sys.assembleK(), f = yield* sys.factorP(K), M = sys.assembleM(opt.consistentMass !== false);
  if (!hasMass(M)) throw new ModelError('The model has no mass: give the materials a density or add Point Masses.');
  const { Mr, inertia } = groundMotion(sys, K, M, d, opt.consistentMass !== false), totalMass = participatingMass(M, Mr);
  if (!(totalMass > 0) || !Mr.some(x => x !== 0)) throw new ModelError(`No free mass moves in the ${AX[d]} direction.`);
  const p = Math.min(Math.max(1, Math.round(opt.modes ?? 12)), sys.neq);
  const ts = now(), eig = subspaceIteration(K, f, M, p, cancelled);
  sys.stats.tSolve = now() - ts;
  f.dispose?.();
  // The inertia of a floor that supports hold in its plane goes into those supports.
  const zero = zeroLoads(sys), floors = heldFloorForces(sys, opt.consistentMass !== false), modal: CaseResult[] = [], modes: SpectrumMode[] = [], omegas: number[] = [];
  let cum = 0;
  eig.values.forEach((lam, i) => {
    const phi = eig.vectors[i], Mphi = M.mul(phi), m = dot(phi, Mphi), L = sg * dot(phi, Mr), gamma = L / m, mEff = L * L / m;
    const w = Math.sqrt(lam), T = 2 * Math.PI / w, Sa = spec(T) * scale, A = Sa * g;
    cum += mEff / totalMass;
    modes.push({ T, gamma, mEff, ratio: mEff / totalMass, cumRatio: cum, Sa, baseShear: sg * dot(inertia, phi) * gamma * A });       // the sum of the forces of the structure on its supports
    omegas.push(w);
    const u = new Float64Array(sys.neq); for (let k = 0; k < u.length; k++) u[k] = gamma * A / lam * phi[k];
    const full = sys.expand(u), c = sys.recover(`Mode ${i + 1}: T = ${T.toPrecision(4)} s`, full, floors ? { ...zero, F: floors.mass(full).map(x => lam * x) } : zero);
    if (floors) c.equilibrium = { ...c.equilibrium, error: 0, relError: 0 };
    modal.push(c);
  });
  // Combination of every response component over the modes.
  const combine = (get: (c: CaseResult) => Float64Array | undefined): Float64Array => {
    const n = get(modal[0])?.length ?? 0, out = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      let s = 0;
      for (let i = 0; i < modal.length; i++) {
        const ri = get(modal[i])![k];
        if (comb === 'SRSS') s += ri * ri;
        else for (let j = 0; j < modal.length; j++) s += cqcRho(omegas[i], omegas[j], zeta) * ri * get(modal[j])![k];
      }
      out[k] = Math.sqrt(Math.max(0, s));
    }
    return out;
  };
  // Base shear: the same combination of the modal base shears.
  const vs = Float64Array.from(modes.map(m => m.baseShear));
  let V2 = 0;
  for (let i = 0; i < modes.length; i++) for (let j = 0; j < modes.length; j++) V2 += (comb === 'SRSS' ? (i === j ? 1 : 0) : cqcRho(omegas[i], omegas[j], zeta)) * vs[i] * vs[j];
  const combined: CaseResult = {
    name: `${comb} combination (absolute values)`, u: combine(c => c.u), reactions: combine(c => c.reactions), beamQ: combine(c => c.beamQ), beamD: combine(c => c.beamD),
    beamW: new Float64Array(6 * sys.nb), shellS: combine(c => c.shellS), springF: combine(c => c.springF), ...(sys.nv ? { solidS: combine(c => c.solidS), solidN: combine(c => c.solidN) } : {}),
    equilibrium: { applied: [0, 0, 0], reactions: [0, 0, 0], error: 0, relError: 0, maxResidual: 0 }, active: null, iterations: 1,
  };
  const out = sys.finish('spectrum', [combined, ...modal], [], t0, `, ${comb} of ${modes.length} modes, base shear ${Math.sqrt(V2).toPrecision(4)} N`);
  out.spectrum = { direction: `${sg < 0 ? '-' : ''}${AX[d]}`, combination: comb, damping: zeta, totalMass, baseShear: Math.sqrt(V2), modes, spectrum: specName };
  out.notes.push(`Response spectrum (${specName}${scale !== 1 ? `, scaled by ${scale}` : ''}), ${comb} combination${comb === 'CQC' ? ` with ${(zeta * 100).toPrecision(3)} % damping` : ''}. Not a code-compliant seismic design check.`);
  out.notes.push('Combined values are absolute values of each quantity on its own (an envelope); they are not one deformed shape. Pick a mode in the case list to see a modal response.');
  if (cum < 0.9) out.messages.push(`The ${modes.length} modes used carry ${(cum * 100).toFixed(1)} % of the mass in ${AX[d]}; ask for more modes to reach 90 %.`);
  return out;
}
const AX = ['x', 'y', 'z'];

// ---- time history -------------------------------------------------------------------------
export const solveHistory = (model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): FEResult => runSerial(solveHistorySteps(model, opt, cancelled));
export function* solveHistorySteps(model: FEModel, opt: AnalysisOptions, cancelled?: () => boolean): Steps<FEResult> {
  const t0 = now(), warn = checkModel(model, opt), sys = new FESystem(model, cancelled);
  sys.messages.push(...warn);
  const rec = (opt.record ?? []).filter(x => x.length >= 2 && Number.isFinite(x[0]) && Number.isFinite(x[1])).sort((a, b) => a[0] - b[0]);
  if (rec.length < 2) throw new ModelError('The record needs at least two rows of time and value.');
  sys.presc.fill(0);       // settlements of supports are not part of the dynamic response
  const ground = (opt.input ?? 'ground').trim().toLowerCase() === 'ground';
  const { d, sg } = parseDirection(opt.direction ?? 'x');
  const K = sys.assembleK(), M = sys.assembleM(opt.consistentMass !== false);
  if (!hasMass(M)) throw new ModelError('The model has no mass: give the materials a density or add Point Masses.');
  // Load shape: −M r g (ground acceleration in g) or the free-DOF loads of a load set.
  let P: Float64Array, Lc: CaseLoads | null = null;
  const { Mr, inertia, shear, mass, follows } = groundMotion(sys, K, M, d, opt.consistentMass !== false), floors = heldFloorForces(sys, opt.consistentMass !== false);
  if (ground) { P = Float64Array.from(Mr, x => -sg * x * model.g); }
  else {
    const name = opt.input!.trim(), loads = sys.buildLoads(false), lc = model.cases.indexOf(name), c = model.combos.find(x => x.name === name);
    if (lc < 0 && !c) throw new ModelError(`Input must be "ground" or the name of a load case or combination; "${name}" is neither. Cases: ${model.cases.join(', ') || 'none'}.`);
    Lc = lc >= 0 ? loads[lc] : sys.combine(loads, c!.factors);
    P = sys.rhs(Lc.F);
  }
  const value = (t: number): number => {
    if (t <= rec[0][0]) return rec[0][1];
    for (let i = 1; i < rec.length; i++) if (t <= rec[i][0]) { const s = (t - rec[i - 1][0]) / (rec[i][0] - rec[i - 1][0]); return rec[i - 1][1] + s * (rec[i][1] - rec[i - 1][1]); }
    return rec[rec.length - 1][1];
  };
  let spacing = Infinity; for (let i = 1; i < rec.length; i++) if (rec[i][0] - rec[i - 1][0] > 0) spacing = Math.min(spacing, rec[i][0] - rec[i - 1][0]);
  const dt = opt.dt && opt.dt > 0 ? opt.dt : spacing;
  const duration = opt.duration && opt.duration > 0 ? opt.duration : rec[rec.length - 1][0] - rec[0][0];
  const nSteps = Math.max(1, Math.round(duration / dt));
  if (nSteps > 200000) throw new ModelError(`That is ${nSteps} time steps; use a larger time step or a shorter duration (at most 200,000 steps).`);
  // Rayleigh damping: ratio zeta at the two periods Ta and Tb (by default the first two modes).
  const zeta = opt.damping ?? 0.05;
  let Ta = opt.periodA ?? 0, Tb = opt.periodB ?? 0;
  if (!(Ta > 0) || !(Tb > 0)) {
    // By default the two modes (of the twelve lowest) that respond most to this input: the largest effective mass in
    // the direction of a ground motion, or the largest participation (φᵀP)²/φᵀMφ of a load.
    const fK = yield* sys.factorP(K), eig = subspaceIteration(K, fK, M, Math.min(12, sys.neq), cancelled); fK.dispose?.();
    const ranked = eig.values.map((l, i) => { const phi = eig.vectors[i], m = dot(phi, M.mul(phi)), L = dot(phi, P); return { T: 2 * Math.PI / Math.sqrt(l), w: L * L / m }; }).sort((x, y) => y.w - x.w);
    if (!(Ta > 0)) Ta = ranked[0].T;
    if (!(Tb > 0)) Tb = (ranked[1] ?? ranked[0]).T;
  }
  const wa = 2 * Math.PI / Ta, wb = 2 * Math.PI / Tb, a0 = 2 * zeta * wa * wb / (wa + wb), a1 = 2 * zeta / (wa + wb);
  // Newmark, average acceleration (γ = 1/2, β = 1/4).
  const c1 = 4 / (dt * dt), c2 = 2 / dt;
  const Keff = K.axpy(c1 + c2 * a0, M).axpy(c2 * a1, K);
  const fe = yield* sys.factorP(Keff, 'The structure');
  const n = sys.neq, t0r = rec[0][0];
  let u = new Float64Array(n), v = new Float64Array(n), a = new Float64Array(n);
  const p0 = value(t0r);
  if (p0 !== 0) { const fK = yield* sys.factorP(K); const x = fK.solve(Float64Array.from(P, y => y * p0)); fK.dispose?.(); u = Float64Array.from(x); }
  const mon = opt.monitor, monQ = mon ? sys.nodeAxes.get(mon.node) : undefined;
  const monitorOf = (x: Float64Array): number => {
    if (!mon) return 0;
    const full = sys.expand(x);
    if (!monQ) return full[6 * mon.node + mon.dof];
    const o = 6 * mon.node + (mon.dof >= 3 ? 3 : 0), k = mon.dof % 3;
    return monQ[k] * full[o] + monQ[3 + k] * full[o + 1] + monQ[6 + k] * full[o + 2];
  };
  // Base shear: the forces of all supports in the direction of the motion. When a support holds a floor in its plane it takes a part that
  // the members do not show; then the sum comes from the balance of loads, inertia and damping of the whole structure.
  let push = 0;
  if (Lc) { const F = Float64Array.from(Lc.F); for (let i = 0; i < F.length; i++) if (sys.fixed[i] === 1) F[i] = 0; sys.toGlobalAxes(F); for (let i = d; i < F.length; i += 6) push += F[i]; }
  const shearOf = (x: Float64Array, f: number) => (follows ? sg * dot(shear, x) : sg * (push * f - dot(inertia, a) - a0 * dot(inertia, v) - a1 * dot(shear, v)) - (ground ? mass * model.g * f : 0));
  // Frames every `stride` steps, so that their times are whole multiples of the time step.
  const nFrames = Math.max(2, Math.min(Math.round(opt.frames ?? 100), nSteps + 1));
  const frameStep = Math.max(1, Math.round(nSteps / (nFrames - 1)));
  const ts: number[] = [], mons: number[] = [], shears: number[] = [], frames: { t: number; u: Float64Array; f: number; dyn: Float64Array | null }[] = [];
  /** Inertia and damping forces on floors held in their plane, at the present state. */
  const dynamic = (f: number): Float64Array | null => {
    if (!floors) return null;
    const A = sys.expand(a), V = sys.expand(v), C = sys.expand(v);
    for (let i = 0; i < A.length; i++) A[i] += a0 * V[i];
    // Absolute acceleration: the ground moves every node that is not held.
    if (ground) for (let n = 0; n < sys.nn; n++) { const Q = sys.nodeAxes.get(n); for (let j = 0; j < 3; j++) A[6 * n + j] += sg * model.g * f * (Q ? Q[3 * j + d] : j === d ? 1 : 0); }
    const F = floors.mass(A), S = floors.stiffness(C);
    return F.map((x, i) => x + a1 * S[i]);
  };
  let peak = { t: t0r, value: 0, u: u, f: p0, dyn: dynamic(p0) }, peakV = { t: t0r, value: 0 }, nextFrame = 0;
  const record = (i: number, t: number, f: number) => {
    const m = monitorOf(u), V = shearOf(u, f);
    ts.push(t); mons.push(m); shears.push(V);
    if (Math.abs(m) > Math.abs(peak.value) || (!mon && Math.abs(V) > Math.abs(peak.value))) peak = { t, value: mon ? m : V, u: Float64Array.from(u), f, dyn: dynamic(f) };
    if (Math.abs(V) > Math.abs(peakV.value)) peakV = { t, value: V };
    if (i >= nextFrame - 1e-9) { frames.push({ t, u: Float64Array.from(u), f, dyn: dynamic(f) }); nextFrame += frameStep; }
  };
  record(0, t0r, p0);
  const Mu = new Float64Array(n), tmp = new Float64Array(n), rhs = new Float64Array(n);
  for (let i = 1; i <= nSteps; i++) {
    if (cancelled?.() && i % 50 === 0) throw new Error('Analysis cancelled');
    const t = t0r + i * dt, f = value(t);
    // p̂ = p + M(c1 u + 2 c2 v + a) + C(c2 u + v), with C = a0 M + a1 K.
    for (let k = 0; k < n; k++) tmp[k] = (c1 + c2 * a0) * u[k] + (2 * c2 + a0) * v[k] + a[k];
    M.mul(tmp, Mu);
    for (let k = 0; k < n; k++) tmp[k] = a1 * (c2 * u[k] + v[k]);
    const Kc = K.mul(tmp);
    for (let k = 0; k < n; k++) rhs[k] = P[k] * f + Mu[k] + Kc[k];
    const un = fe.solve(rhs);
    for (let k = 0; k < n; k++) {
      const du = un[k] - u[k], vn = c2 * du - v[k], an = c1 * du - 2 * c2 * v[k] - a[k];
      u[k] = un[k]; v[k] = vn; a[k] = an;
    }
    record(i, t, f);
  }
  fe.dispose?.();
  // Member forces of the frames (from the displacements, plus the member loads of the load set at that time).
  const caseAt = (name: string, x: Float64Array, f: number, dyn: Float64Array | null): CaseResult => {
    const q = Lc ? sys.combine([Lc], [f]) : zeroLoads(sys);
    return sys.recover(name, sys.expand(x), dyn ? { ...q, F: q.F.map((y, i) => y - dyn[i]) } : q);
  };
  const cases = [caseAt(`Peak: t = ${peak.t.toPrecision(4)} s`, peak.u, peak.f, peak.dyn), ...frames.map(fr => caseAt(`t = ${fr.t.toPrecision(4)} s`, fr.u, fr.f, fr.dyn))];
  for (const c of cases) c.equilibrium = { ...c.equilibrium, error: 0, relError: 0 };   // inertia and damping forces are not loads
  const out = sys.finish('history', cases, [], t0, `, ${nSteps} steps of ${dt.toPrecision(3)} s, peak ${peak.value.toPrecision(4)} at ${peak.t.toPrecision(4)} s`);
  out.history = { t: ts, monitor: mons, baseShear: shears, frameTimes: frames.map(fr => fr.t), peak: { t: peak.t, value: peak.value }, peakShear: peakV, dt, damping: { zeta, a0, a1, Ta, Tb }, input: ground ? 'ground acceleration (g)' : opt.input!, direction: `${sg < 0 ? '-' : ''}${AX[d]}` };
  out.notes.push(`Newmark average acceleration, Δt = ${dt.toPrecision(3)} s; Rayleigh damping ${(zeta * 100).toPrecision(3)} % at T = ${Ta.toPrecision(3)} s and ${Tb.toPrecision(3)} s${opt.periodA && opt.periodB ? '' : ' (the modes that respond most to the input)'} (a0 = ${a0.toPrecision(3)} 1/s, a1 = ${a1.toPrecision(3)} s). The analysis starts at rest in static equilibrium with the load at the first time of the record. Not a code-compliant seismic design check.`);
  if (dt > Ta / 10) out.messages.push(`The time step (${dt.toPrecision(3)} s) is more than a tenth of the period ${Ta.toPrecision(3)} s; the response at that period loses accuracy. Use a smaller time step.`);
  return out;
}
