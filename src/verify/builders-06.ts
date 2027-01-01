/**
 * Benchmark builders added in version 0.6: large-displacement frames (the cantilever rolled into a circle by an
 * end moment, Lee's frame, the Williams toggle), two-node springs and point masses. All values SI except Lee's
 * frame, which uses the consistent units of the NAFEMS problem and is checked through dimensionless ratios.
 */
import { v, V3, planeFromAxes } from '../geom/vec';
import { material, secGeneric, SupportPart, ElementPart } from '../fe/model';
import { beamChain, support, pointLoad, spring, pointMass } from '../fe/parts';
import { nearestNode, memberForces } from '../fe/post';
import type { Builder, Built } from './builders';
import { mk, BUILDERS } from './builders';
import type { FEResult } from '../fe/system';

/** Every node of a model in the X–Z plane is held out of that plane. */
function inPlane(els: ElementPart[]): SupportPart[] {
  const seen = new Set<string>(), out: SupportPart[] = [];
  for (const e of els) if (e.kind === 'beam') for (const p of [e.a, e.b]) { const k = `${p.x.toFixed(9)},${p.z.toFixed(9)}`; if (!seen.has(k)) { seen.add(k); out.push(support(p, 'uy rx rz')); } }
  return out;
}
/** First maximum of the load factor along the path, with the monitored displacement there. */
function firstPeak(r: FEResult): [number, number] {
  const p = r.path ?? [];
  let k = 1;
  while (k < p.length && p[k][0] >= p[k - 1][0]) k++;
  const a = p[Math.max(0, k - 2)], b = p[k - 1], c = p[Math.min(p.length - 1, k)];
  // Parabola through the three points around the peak, in the monitored displacement. The peak is flat: the displacement of the
  // highest step alone scatters by 1 % with the step size.
  const x = [a[2] ?? a[1], b[2] ?? b[1], c[2] ?? c[1]], y = [a[0], b[0], c[0]];
  const den = (x[0] - x[1]) * (x[0] - x[2]) * (x[1] - x[2]);
  if (!(Math.abs(den) > 0) || k >= p.length) return [b[0], b[2] ?? 0];
  const A = (x[2] * (y[1] - y[0]) + x[1] * (y[0] - y[2]) + x[0] * (y[2] - y[1])) / den, B = (x[2] ** 2 * (y[0] - y[1]) + x[1] ** 2 * (y[2] - y[0]) + x[0] ** 2 * (y[1] - y[2])) / den;
  if (!(A < 0)) return [b[0], b[2] ?? 0];
  const xs = -B / (2 * A), C = y[0] - A * x[0] ** 2 - B * x[0];
  return [A * xs * xs + B * xs + C, b[2] === undefined ? 0 : xs];
}

/** Cantilever along X, in the X–Z plane, with an end moment M = frac · 2π EI/L that bends it upwards. */
export const rollup: Builder = (p) => {
  const n = Math.round(p.n ?? 20), L = p.L, EI = p.E * p.I, M = (p.frac ?? 1) * 2 * Math.PI * EI / L;
  const mat = material('Steel', p.E, 0.3, 0, 1e9, 0), sec = secGeneric('Strip', p.A, p.I, p.I, 2 * p.I);
  const els = beamChain(v(0, 0, 0), v(L, 0, 0), n, mat, sec), tip = v(L, 0, 0);
  const sups = [...inPlane(els), support(v(0, 0, 0), 'fixed')];
  const rho = EI / M, phi = L / rho;
  return {
    model: mk(els, sups, [pointLoad(tip, v(0, 0, 0), v(0, -M, 0))]), options: { kind: 'nonlinear', steps: Math.round(p.steps ?? 20), tol: 1e-10, maxIter: 60 },
    quantities: {
      tipX: r => r.cases[0].u[6 * nearestNode(r.model, tip)],
      tipZ: r => r.cases[0].u[6 * nearestNode(r.model, tip) + 2],
      tipRotation: r => -r.cases[0].u[6 * nearestNode(r.model, tip) + 4],
      tipXPlusL: r => r.cases[0].u[6 * nearestNode(r.model, tip)] + L,
    },
    reference: () => ({ tipX: rho * Math.sin(phi) - L, tipZ: rho * (1 - Math.cos(phi)), tipRotation: phi }),
  };
};

/** Lee's frame (NAFEMS NL7): two members of length L at a right angle, pinned at both far ends, load at L/5 from the corner. */
export const leeFrame: Builder = (p) => {
  const n = Math.round(p.n ?? 20), L = p.L, mat = material('M', p.E, 0.3, 0, 1e9, 0), sec = secGeneric('Rect', p.A, p.I, p.I, 2 * p.I);
  const els = [...beamChain(v(0, 0, 0), v(0, 0, L), n, mat, sec), ...beamChain(v(0, 0, L), v(L, 0, L), n, mat, sec)];
  const at = v(L / 5, 0, L), Pref = p.Pref ?? 2.2;
  const sups = [...inPlane(els), support(v(0, 0, 0), 'ux uz'), support(v(L, 0, L), 'ux uz')];
  const model = mk(els, sups, [pointLoad(at, v(0, 0, -Pref))]);
  const EI = p.E * p.I;
  return {
    model, options: { kind: 'nonlinear', arcLength: true, steps: Math.round(p.steps ?? 120), tol: 1e-9, maxIter: 40, monitor: { node: nearestNode(model, at), dof: 2 } },
    quantities: {
      limitLoadRatio: r => firstPeak(r)[0] * Pref * L * L / EI,
      limitDeflectionRatio: r => -firstPeak(r)[1] / L,
    },
  };
};

/**
 * Exact load–deflection path of the symmetric half of a shallow clamped toggle (planar extensible elastica,
 * no shear deformation), by shooting from the support. Unknowns: the constant internal force (nx, ny) and the
 * moment at the support; conditions at the crown: no rotation, no horizontal movement, the given deflection.
 * Returns the largest crown load 2·|ny| found by stepping the deflection, refined by a parabola.
 */
export function toggleElastica(a: number, h: number, EA: number, EI: number): { Pmax: number; wAtMax: number } {
  const L0 = Math.hypot(a, h), psi = Math.atan2(h, a), N = 400, ds = L0 / N;
  const shoot = (z: number[]): number[] => {
    const [nx, ny, m0] = z;
    let x = 0, y = 0, th = psi, m = m0;
    const rhs = (th: number, m: number) => { const lam = 1 + (nx * Math.cos(th) + ny * Math.sin(th)) / EA, c = Math.cos(th), s = Math.sin(th); return [lam * c, lam * s, m / EI, -(lam * c * ny - lam * s * nx)]; };
    for (let i = 0; i < N; i++) {
      const k1 = rhs(th, m), k2 = rhs(th + ds / 2 * k1[2], m + ds / 2 * k1[3]), k3 = rhs(th + ds / 2 * k2[2], m + ds / 2 * k2[3]), k4 = rhs(th + ds * k3[2], m + ds * k3[3]);
      x += ds / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]); y += ds / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]);
      th += ds / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]); m += ds / 6 * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3]);
    }
    return [x, y, th];
  };
  const solve = (w: number, z0: number[]): number[] => {
    let z = [...z0];
    const target = [a, h - w, psi], sc = [EA * 1e-3, EA * 1e-3, EI / L0];
    for (let it = 0; it < 50; it++) {
      const f = shoot(z).map((val, i) => val - target[i]);
      if (Math.max(Math.abs(f[0]), Math.abs(f[1])) < 1e-13 * L0 && Math.abs(f[2]) < 1e-13) return z;
      const J = [0, 1, 2].map(j => { const zz = [...z]; zz[j] += sc[j] * 1e-6; const g = shoot(zz).map((val, i) => val - target[i]); return g.map((gi, i) => (gi - f[i]) / (sc[j] * 1e-6)); });
      // Solve J dz = -f (J[j][i] = d f_i / d z_j), 3x3 by Cramer.
      const Mx = [[J[0][0], J[1][0], J[2][0]], [J[0][1], J[1][1], J[2][1]], [J[0][2], J[1][2], J[2][2]]];
      const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det(Mx), dz = [0, 1, 2].map(c => det(Mx.map((row, r) => row.map((val, k) => (k === c ? -f[r] : val)))) / D);
      z = z.map((zi, i) => zi + dz[i]);
    }
    throw new Error('Elastica shooting did not converge');
  };
  let z = [0, 0, 0], best = { P: -Infinity, w: 0 }, prev: [number, number][] = [];
  for (let k = 1; k <= 400; k++) {
    const w = 2 * h * k / 400;
    z = solve(w, z);
    const P = -2 * z[1];
    prev.push([w, P]);
    if (P > best.P) best = { P, w };
    else if (prev.length > 3) break;
  }
  // Parabola through the largest value and its neighbours.
  const i = prev.findIndex(q => q[1] === best.P), [w0, p0] = prev[i - 1], [w1, p1] = prev[i], [w2, p2] = prev[i + 1];
  const den = (w0 - w1) * (w0 - w2) * (w1 - w2), A = (w2 * (p1 - p0) + w1 * (p0 - p2) + w0 * (p2 - p1)) / den, B = (w2 ** 2 * (p0 - p1) + w1 ** 2 * (p2 - p0) + w0 ** 2 * (p1 - p2)) / den, C = p0 - A * w0 ** 2 - B * w0;
  const ws = -B / (2 * A);
  return { Pmax: A * ws * ws + B * ws + C, wAtMax: ws };
}

/** Williams toggle: two members from clamped supports at ±a to the crown at height h, load at the crown. */
export const toggle: Builder = (p) => {
  const n = Math.round(p.n ?? 10), a = p.a, h = p.h, E = p.E, A = p.EA / E, I = p.EI / E;
  const mat = material('Aluminum', E, 0.33, 0, 1e9, 0), sec = secGeneric('Strip', A, I, I, 2 * I);
  const crown = v(0, 0, h), els = [...beamChain(v(-a, 0, 0), crown, n, mat, sec), ...beamChain(crown, v(a, 0, 0), n, mat, sec)];
  const Pref = p.Pref ?? 200;
  const sups = [...inPlane(els), support(v(-a, 0, 0), 'fixed'), support(v(a, 0, 0), 'fixed')];
  const model = mk(els, sups, [pointLoad(crown, v(0, 0, -Pref))]);
  return {
    model, options: { kind: 'nonlinear', arcLength: true, steps: Math.round(p.steps ?? 80), tol: 1e-9, maxIter: 40, monitor: { node: nearestNode(model, crown), dof: 2 } },
    quantities: { limitLoad: r => firstPeak(r)[0] * Pref, deflectionAtLimit: r => -firstPeak(r)[1] },
    reference: () => { const e = toggleElastica(a, h, p.EA, p.EI); return { limitLoad: e.Pmax, deflectionAtLimit: e.wAtMax }; },
  };
};

/**
 * Two-node springs. case 1: a cantilever along X whose tip is tied to a fixed point below it by a vertical spring k
 * (global axes); tip deflection P/(k + 3EI/L³). case 2: a column whose base sits on a short spring that is rigid
 * except for rotation about Y (spring axes): tip sway H L³/(3EI) + H L²/kr.
 */
export const springs: Builder = (p): Built => {
  const n = Math.round(p.n ?? 4), L = p.L, E = p.E, I = p.I, A = p.A, kc = Math.round(p.case ?? 1);
  const mat = material('Steel', E, 0.3, 0, 1e9, 0), sec = secGeneric('Bar', A, I, I, 2 * I), rigid = 1e6 * E * A;
  if (kc === 1) {
    const tip = v(L, 0, 0), anchor = v(L, 0, -1);
    const els = [...beamChain(v(0, 0, 0), tip, n, mat, sec), spring(anchor, tip, [0, 0, p.k, 0, 0, 0])];
    return {
      model: mk(els, [support(v(0, 0, 0), 'fixed'), support(anchor, 'fixed')], [pointLoad(tip, v(0, 0, -p.P))]), options: { kind: 'static' },
      quantities: { tipDeflection: r => -r.cases[0].u[6 * nearestNode(r.model, tip) + 2], springForce: r => -(r.cases[0].springF?.[2] ?? 0) },
    };
  }
  const eps = 1e-3 * L, base = v(0, 0, eps), top = v(0, 0, eps + L);
  const els = [spring(v(0, 0, 0), base, [rigid, rigid, rigid, rigid, p.kr, rigid], { local: true }), ...beamChain(base, top, n, mat, sec)];
  return {
    model: mk(els, [support(v(0, 0, 0), 'fixed')], [pointLoad(top, v(p.H, 0, 0))]), options: { kind: 'static' },
    quantities: { tipSway: r => r.cases[0].u[6 * nearestNode(r.model, top)] },
  };
};

/**
 * Point masses. case 1: a massless cantilever with a tip mass m, f = √(3EI/(m L³))/2π. case 2: a massless shaft fixed
 * at one end with a disc of inertia J about its axis at the other, f = √(GJt/(L J))/2π.
 */
export const pointMasses: Builder = (p) => {
  const n = Math.round(p.n ?? 4), L = p.L, kc = Math.round(p.case ?? 1);
  const mat = material('Steel', p.E, p.nu ?? 0.3, 0, 1e9, 0), sec = secGeneric('Bar', p.A, p.I, p.I, p.J), tip = v(L, 0, 0);
  const els = [...beamChain(v(0, 0, 0), tip, n, mat, sec), kc === 1 ? pointMass(tip, p.m) : pointMass(tip, 0, [p.Jm, 0, 0])];
  const sups = [support(v(0, 0, 0), 'fixed')];
  // The other motions are held so that the mode asked for is the only one (the beam itself has no mass).
  for (let i = 1; i <= n; i++) sups.push(support(v(L * i / n, 0, 0), kc === 1 ? 'ux uy rx rz' : 'ux uy uz ry rz'));
  return {
    model: mk(els, sups, []), options: { kind: 'modal', modes: 1 },
    quantities: { f1: r => r.modes[0].value },
  };
};

Object.assign(BUILDERS, { rollup, leeFrame, toggle, springs, pointMasses });

/**
 * Beam of two elements on a pin and an inclined roller: the roller stands on a plane at angle t to the horizontal and
 * slides along it. Load P at midspan. By statics the roller pushes at right angles to its plane, so its vertical part is
 * P/2 and its horizontal part P/2 tan t, and the beam carries the compression P/2 tan t.
 */
const inclinedRoller: Builder = p => {
  const t = p.t * Math.PI / 180, L = p.L, mat = material('Test material', p.E, 0.3, 0, 355e6, 0), sec = secGeneric('Test section', p.A, p.I, p.I, 2e-6), mid = v(L / 2, 0, 0), end = v(L, 0, 0);
  const els = [...beamChain(v(0, 0, 0), mid, 1, mat, sec), ...beamChain(mid, end, 1, mat, sec)];
  const sups = [support(v(0, 0, 0), 'ux uy uz rx'), support(end, 'uy uz', { axes: planeFromAxes(v(), v(Math.cos(t), 0, Math.sin(t)), v(0, 1, 0)) })];
  const R = (r: FEResult, x: V3, d: number) => r.cases[0].reactions[6 * nearestNode(r.model, x) + d];
  return {
    model: mk(els, sups, [pointLoad(mid, v(0, 0, -p.P))]), options: { kind: 'static' },
    quantities: {
      rollerZ: r => R(r, end, 2), rollerX: r => -R(r, end, 0), pinX: r => R(r, v(), 0), axial: r => memberForces(r.model, r.cases[0], 1, L / 4)[0], moment: r => memberForces(r.model, r.cases[0], 1, 0)[4],
      // The roller moves along its plane by what the beam shortens: N L/EA = u cos t.
      slide: r => { const n = nearestNode(r.model, end), u = r.cases[0].u; return -(u[6 * n] * Math.cos(t) + u[6 * n + 2] * Math.sin(t)); },
      equilibriumError: r => r.cases[0].equilibrium.relError,
    },
  };
};
Object.assign(BUILDERS, { inclinedRoller });
