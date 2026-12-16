/**
 * Benchmark builders for the response spectrum and time history analyses (version 0.6): a single-degree-of-
 * freedom oscillator (a massless cantilever with a tip mass, every other motion held) and a two-storey shear
 * building, against closed-form solutions.
 */
import { v } from '../geom/vec';
import { material, secRect, G_STANDARD } from '../fe/model';
import { beamChain, support, pointLoad, pointMass } from '../fe/parts';
import { nearestNode } from '../fe/post';
import type { Builder, Built } from './builders';
import { mk, BUILDERS } from './builders';
import type { FEResult } from '../fe/system';
import { cqcRho } from '../fe/dynamics';

const g = G_STANDARD;
/** Massless vertical cantilever (height L, solid b × d section) with a mass m at the top; only the sway in x and the rotation about y are free. */
function sdofModel(p: Record<string, number>, loads = false) {
  const L = p.L, top = v(0, 0, L), mat = material('Massless', p.E, 0.3, 0, 355e6, 0), sec = secRect(p.b, p.d);
  const els = [...beamChain(v(0, 0, 0), top, 4, mat, sec), pointMass(top, p.m)];
  const sups = [support(v(0, 0, 0), 'fixed'), ...[1, 2, 3, 4].map(i => support(v(0, 0, L * i / 4), 'uy uz rx rz'))];
  const model = mk(els, sups, loads ? [pointLoad(top, v(p.P ?? 1000, 0, 0), v(), 'P')] : []);
  return { model, top: nearestNode(model, top), k: 3 * p.E * p.b * p.d ** 3 / 12 / L ** 3 };
}
const interp = (t: number[], y: number[], x: number) => { for (let i = 1; i < t.length; i++) if (t[i] >= x - 1e-12) { const s = (x - t[i - 1]) / (t[i] - t[i - 1] || 1); return y[i - 1] + s * (y[i] - y[i - 1]); } return y[y.length - 1]; };

/** Response spectrum of the oscillator: case 1 ASCE 7-16 spectrum, case 2 a table Sa = 0.5 − 0.2 T (g, T in s). */
export const spectrumSdof: Builder = (p): Built => {
  const { model, top } = sdofModel(p), table = Math.round(p.table ?? 0) === 1;
  return {
    model, options: { kind: 'spectrum', direction: 'x', modes: 2, combination: 'SRSS', SDS: p.SDS, SD1: p.SD1, TL: p.TL, ...(table ? { table: [[0, 0.5], [2, 0.1]] } : {}) },
    quantities: { period: r => r.spectrum!.modes[0].T, baseShear: r => r.spectrum!.baseShear, tipDisplacement: r => r.cases[0].u[6 * top], massRatio: r => r.spectrum!.modes[0].ratio },
  };
};

/** Two-storey shear building: equal storey stiffness k = 12EI/h³ (one column per storey, floors held against rotation) and floor masses m. */
export const shearBuilding: Builder = (p): Built => {
  const h = p.h, mat = material('Massless', p.E, 0.3, 0, 355e6, 0), sec = secRect(p.b, p.d), f1 = v(0, 0, h), f2 = v(0, 0, 2 * h);
  const els = [...beamChain(v(0, 0, 0), f1, 1, mat, sec), ...beamChain(f1, f2, 1, mat, sec), pointMass(f1, p.m), pointMass(f2, p.m)];
  const model = mk(els, [support(v(0, 0, 0), 'fixed'), support(f1, 'uy uz rx ry rz'), support(f2, 'uy uz rx ry rz')], []);
  const roof = nearestNode(model, f2), Sa = 0.5;
  const comb = Math.round(p.comb ?? 1) === 2 ? 'CQC' : 'SRSS';
  return {
    model, options: { kind: 'spectrum', direction: 'x', modes: 2, combination: comb, damping: p.zeta ?? 0.05, table: [[0, Sa], [10, Sa]], consistentMass: false },
    quantities: { T1: r => r.spectrum!.modes[0].T, T2: r => r.spectrum!.modes[1].T, ratio1: r => r.spectrum!.modes[0].ratio, baseShear: r => r.spectrum!.baseShear, roof: r => r.cases[0].u[6 * roof] },
    reference: () => {
      // Hand calculation: K = k[[2, −1], [−1, 1]], M = m I.
      const k = 12 * p.E * p.b * p.d ** 3 / 12 / h ** 3, m = p.m, s5 = Math.sqrt(5);
      const w = [Math.sqrt((3 - s5) / 2 * k / m), Math.sqrt((3 + s5) / 2 * k / m)], phi = [[1, (1 + s5) / 2], [1, (1 - s5) / 2]];
      const modal = phi.map((f, i) => { const L = m * (f[0] + f[1]), mm = m * (f[0] ** 2 + f[1] ** 2), G = L / mm; return { mEff: L * L / mm, roof: G * f[1] * Sa * g / w[i] ** 2 }; });
      const V = modal.map(x => x.mEff * Sa * g), rho = cqcRho(w[0], w[1], p.zeta ?? 0.05);
      const cross = comb === 'CQC' ? 2 * rho : 0;
      return {
        T1: 2 * Math.PI / w[0], T2: 2 * Math.PI / w[1], ratio1: modal[0].mEff / (2 * m),
        baseShear: Math.sqrt(V[0] ** 2 + V[1] ** 2 + cross * V[0] * V[1]),
        roof: Math.sqrt(modal[0].roof ** 2 + modal[1].roof ** 2 + cross * modal[0].roof * modal[1].roof),
      };
    },
  };
};

/**
 * Time history of the oscillator under a load P(t) at the top. Case 1: harmonic P sin(Ωt) from rest, Ω = ratio·ω.
 * Case 2: free vibration from the static deflection under P (the load is removed at t = 0⁺).
 */
export const historySdof: Builder = (p): Built => {
  const { model, top, k } = sdofModel(p, true), m = p.m, w = Math.sqrt(k / m), T = 2 * Math.PI / w, z = p.zeta, wd = w * Math.sqrt(1 - z * z), Td = 2 * Math.PI / wd, P0 = p.P ?? 1000;
  const kc = Math.round(p.case ?? 1), cycles = p.cycles ?? 6;
  if (kc === 1) {
    const W = p.ratio * w, dt = T / 200, n = Math.round(cycles * T / dt);
    const record = Array.from({ length: n + 1 }, (_, i) => [i * dt, Math.sin(W * i * dt)]);
    // Closed form (Chopra, Dynamics of Structures, section 3.2): particular part C sin Ωt + D cos Ωt plus the free vibration that starts it from rest.
    const b = p.ratio, den = (1 - b * b) ** 2 + (2 * z * b) ** 2, C = P0 / k * (1 - b * b) / den, D = P0 / k * (-2 * z * b) / den, A = -D, B = (z * w * A - C * W) / wd;
    const exact = (t: number) => Math.exp(-z * w * t) * (A * Math.cos(wd * t) + B * Math.sin(wd * t)) + C * Math.sin(W * t) + D * Math.cos(W * t);
    const ts = record.map(x => x[0]);
    return {
      model, options: { kind: 'history', input: 'P', record, dt, damping: z, periodA: T, periodB: T, monitor: { node: top, dof: 0 }, frames: 50 },
      quantities: { peak: r => Math.max(...r.history!.monitor.map(Math.abs)), atEnd: r => r.history!.monitor[r.history!.monitor.length - 1], at3T: r => interp(r.history!.t, r.history!.monitor, 3 * T) },
      reference: () => ({ peak: Math.max(...ts.map(t => Math.abs(exact(t)))), atEnd: exact(ts[ts.length - 1]), at3T: exact(3 * T) }),
    };
  }
  const dt = Td / 100;
  return {
    model, options: { kind: 'history', input: 'P', record: [[0, 1], [dt / 1000, 0], [cycles * Td + dt, 0]], dt, duration: cycles * Td, damping: z, periodA: T, periodB: T, monitor: { node: top, dof: 0 }, frames: 50 },
    quantities: {
      start: r => r.history!.monitor[0],
      after1: r => interp(r.history!.t, r.history!.monitor, Td) / r.history!.monitor[0],
      after5: r => interp(r.history!.t, r.history!.monitor, 5 * Td) / r.history!.monitor[0],
      halfCycle: r => interp(r.history!.t, r.history!.monitor, Td / 2) / r.history!.monitor[0],
    },
    reference: () => ({ start: P0 / k, after1: Math.exp(-z * w * Td), after5: Math.exp(-5 * z * w * Td), halfCycle: -Math.exp(-z * w * Td / 2) }),
  };
};

Object.assign(BUILDERS, { spectrumSdof, shearBuilding, historySdof });
export type { FEResult };
