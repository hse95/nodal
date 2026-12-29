/**
 * Benchmark builders for buildings: rigid floors, mass source, story results and lateral loads by ASCE 7.
 *
 * Most models are shear buildings: columns whose ends cannot turn or move vertically (uz, rx, ry held at the floors), with a
 * rigid floor at every level. Then a column has the lateral stiffness 12EI/h³ exactly and the building has three degrees of
 * freedom per floor, so the reference values below follow from small hand calculations, written out here independently of the solver.
 */
import { v, V3 } from '../geom/vec';
import { material, secGeneric, buildModel, ElementPart, SupportPart, DiaphragmPart, LoadPart, FEModel, Section } from '../fe/model';
import { beam, support, pointLoad, diaphragm, massSource, spring } from '../fe/parts';
import { nearestNode } from '../fe/post';
import { storyResults, storyLevels, levelMasses, StoryResult } from '../fe/story';
import { nodalMasses } from '../fe/mass';
import { seismicFloorLoads } from '../fe/lateral';
import { equivalentLateralForce, exposureKz, windLoads, torsionAmplification } from '../design/asce7';
import type { FEResult } from '../fe/system';
import { BUILDERS, mk } from './builders';
import type { Builder } from './builders';

const E = 200e9, G0 = 9.80665, KIP = 4448.2216152605, FT = 0.3048, PSF = 47.880258980336;
const mat = material('No mass', E, 0.3, 0, 345e6, 0);
/** Section with the second moments Ix-bending and Iy-bending as given and almost no torsion stiffness, so that a column only bends. */
const sec = (Iy: number, Iz = Iy): Section => secGeneric(`I ${Iy.toExponential(3)}/${Iz.toExponential(3)}`, 0.05, Iy, Iz, 1e-12);
const memo = <T>(f: (r: FEResult) => T) => { const w = new WeakMap<FEResult, T>(); return (r: FEResult): T => { let x = w.get(r); if (x === undefined) { x = f(r); w.set(r, x); } return x; }; };
const u = (r: FEResult, p: V3, d: number, c = 0) => r.cases[c].u[6 * nearestNode(r.model, p) + d];

/** Shear building: columns at `cols` = [x, y, kx, ky] (lateral stiffness per story, the same in all stories), floors at `z`. */
function shearBuilding(cols: number[][], z: number[], extra: LoadPart[], floors = true): { els: ElementPart[]; sups: (SupportPart | DiaphragmPart)[]; loads: LoadPart[] } {
  const els: ElementPart[] = [], sups: (SupportPart | DiaphragmPart)[] = [];
  for (const [x, y, kx, ky] of cols) {
    sups.push(support(v(x, y, 0), 'fixed'));
    let below = 0;
    for (const h of z) {
      // Columns are vertical: local y = global Y, so bending in the X-Z plane is about local y (Iy), in Y-Z about local z (Iz).
      const L = h - below; els.push(beam(v(x, y, below), v(x, y, h), mat, sec(kx * L ** 3 / (12 * E), ky * L ** 3 / (12 * E)), { id: 'column' }));
      sups.push(support(v(x, y, h), 'uz rx ry')); below = h;
    }
  }
  if (floors) z.forEach((h, i) => sups.push(diaphragm(h, { name: `Floor ${i + 1}` })));
  return { els, sups, loads: extra };
}
const weight = (x: number, y: number, z: number, m: number, lc = 'D') => pointLoad(v(x, y, z), v(0, 0, -m * G0), v(), lc);

/**
 * One story, stiffness eccentric in X: four columns at the corners of a x b, the two at x = a with ky = r times the ky of the
 * others, all with kx = s ky(x = 0). The mass m sits in equal parts at the corners, so its center is the middle and J = m (a² + b²)/4.
 * Y and rotation are coupled: K = [[Ky, Ky e], [Ky e, Kθ]] about the center of mass, M = diag(m, J); the frequencies are the
 * roots of a quadratic. X is not coupled.
 */
const eccentricStory: Builder = p => {
  const { a, b, h, k, r, m, s: q } = p, cols = [[0, 0, q * k, k], [a, 0, q * k, k * r], [a, b, q * k, k * r], [0, b, q * k, k]];
  const s = shearBuilding(cols, [h], [...cols.map(([x, y]) => weight(x, y, h, m / 4)), massSource({ D: 1 }, false)]);
  const model = mk(s.els, s.sups, s.loads), Sa = p.Sa ?? 0.5, zeta = 0.05;
  const coupled = (z: FEResult) => z.spectrum!.modes.filter(x => x.ratio > 1e-6).sort((x, y) => y.T - x.T);          // the mode along X takes no part
  const Ky = 2 * k * (1 + r), e = 2 * k * (r - 1) * (a / 2) / Ky, Kt = 4 * q * k * (b / 2) ** 2 + 2 * k * (1 + r) * (a / 2) ** 2, J = m * (a * a + b * b) / 4;
  /** The two coupled modes: ω², shape [uy, θ], and the response to Sa g in Y: static forces m φ Γ Sa g over ω². */
  const modes = () => {
    const A = Ky / m, D = Kt / J, B = Ky * e, tr = A + D, det = A * D - B * B / (m * J), root = Math.sqrt(tr * tr / 4 - det);
    return [tr / 2 - root, tr / 2 + root].map(w2 => { const th = (w2 * m - Ky) / B, mn = m + J * th * th, g = m / mn; return { w: Math.sqrt(w2), uy: g * Sa * G0 / w2, th: g * th * Sa * G0 / w2, mEff: m * m / mn }; });
  };
  const cqc = (x: number[], w: number[]) => { const q = w[1] / w[0], rho = 8 * zeta ** 2 * (1 + q) * q ** 1.5 / ((1 - q * q) ** 2 + 4 * zeta ** 2 * q * (1 + q) ** 2); return Math.sqrt(x[0] ** 2 + x[1] ** 2 + 2 * rho * x[0] * x[1]); };
  return {
    model, options: { kind: 'spectrum', table: [[0, Sa], [10, Sa]], direction: 'y', modes: 3, combination: 'CQC', damping: zeta },
    quantities: {
      T1: q => coupled(q)[0].T, T2: q => coupled(q)[1].T, share1: q => coupled(q)[0].ratio,
      shear: q => q.spectrum!.baseShear, corner: q => u(q, v(0, 0, h), 1), farCorner: q => u(q, v(a, 0, h), 1), rotation: q => u(q, v(0, 0, h), 5),
      storyShear: q => storyResults(q, { dir: 1 }).rows[0].V, storyDrift: q => storyResults(q, { dir: 1 }).rows[0].drift,
      center: q => { const l = levelMasses(q.model, storyLevels(q.model))[0]; return l.x; }, mass: q => q.spectrum!.totalMass,
    },
    reference: () => {
      const M = modes(), w = M.map(x => x.w), c = (f: (x: typeof M[0]) => number) => cqc(M.map(f), w);
      return { T1: 2 * Math.PI / w[0], T2: 2 * Math.PI / w[1], share1: M[0].mEff / m, shear: c(x => x.mEff * Sa * G0), corner: c(x => x.uy - x.th * a / 2), farCorner: c(x => x.uy + x.th * a / 2), rotation: c(x => x.th), drift: c(x => x.uy), a2: a / 2 };
    },
  };
};

/**
 * Uniform shear building with N stories, floor mass m and story stiffness k: ω_n = 2 √(k/m) sin((2n − 1)π / (4N + 2)), mode shape
 * φ_i = sin(i θ_n) with θ_n = (2n − 1)π/(2N + 1). (Chain of equal masses and springs, fixed at one end and free at the other.)
 */
const uniformShear: Builder = p => {
  const N = Math.round(p.N), z = Array.from({ length: N }, (_, i) => (i + 1) * p.h), cols = [[0, 0, p.k / 4, p.k / 2], [6, 0, p.k / 4, p.k / 2], [6, 4, p.k / 4, p.k / 2], [0, 4, p.k / 4, p.k / 2]];
  const s = shearBuilding(cols, z, [...z.flatMap(h => cols.map(([x, y]) => weight(x, y, h, p.m / 4))), massSource({ D: 1 }, false)]);
  const model = mk(s.els, s.sups, s.loads), Sa = p.Sa ?? 0.4, st = memo(r => storyResults(r, { dir: 0 }));
  const mode = (n: number) => {
    const th = (2 * n - 1) * Math.PI / (2 * N + 1), w = 2 * Math.sqrt(p.k / p.m) * Math.sin(th / 2), phi = Array.from({ length: N }, (_, i) => Math.sin((i + 1) * th)), S = phi.reduce((a, x) => a + x, 0), Q = phi.reduce((a, x) => a + x * x, 0), D = S / Q * Sa * G0 / (w * w);
    return { T: 2 * Math.PI / w, share: S * S / Q / N, u: phi.map(x => D * x) };
  };
  const all = Array.from({ length: N }, (_, i) => mode(i + 1)), srss = (f: (m: typeof all[0]) => number) => Math.sqrt(all.reduce((a, m) => a + f(m) ** 2, 0)), drift = (m: typeof all[0], i: number) => m.u[i] - (i ? m.u[i - 1] : 0);
  const along = (r: FEResult) => r.spectrum!.modes.filter(x => x.ratio > 1e-9);          // the modes in Y and in rotation take no part
  const quantities: Record<string, (r: FEResult) => number> = { shear: r => r.spectrum!.baseShear, share1: r => along(r)[0].ratio, top: r => st(r).rows[N - 1].disp, topDrift: r => st(r).rows[N - 1].drift, wrongDrift: r => st(r).rows[N - 1].disp - st(r).rows[N - 2].disp, baseMoment: r => st(r).rows[0].M };
  const ref: Record<string, number> = { shear: srss(m => p.k * m.u[0]), share1: all[0].share, top: srss(m => m.u[N - 1]), topDrift: srss(m => drift(m, N - 1)), wrongDrift: srss(m => m.u[N - 1]) - srss(m => m.u[N - 2]), baseMoment: srss(m => m.u.reduce((a, _x, i) => a + p.k * drift(m, i) * p.h, 0)) };
  for (let i = 0; i < N; i++) {
    quantities[`T${i + 1}`] = r => along(r)[i].T; ref[`T${i + 1}`] = all[i].T;
    quantities[`drift${i + 1}`] = r => st(r).rows[i].drift; ref[`drift${i + 1}`] = srss(m => drift(m, i)); quantities[`V${i + 1}`] = r => st(r).rows[i].V; ref[`V${i + 1}`] = p.k * ref[`drift${i + 1}`];
  }
  return { model, options: { kind: 'spectrum', table: [[0, Sa], [10, Sa]], direction: 'x', modes: 3 * N, combination: 'SRSS' }, quantities, reference: () => ref };
};

/**
 * Accidental torsion: a doubly symmetric story (four corner columns) under the seismic force V = Cs W along X with the
 * eccentricity e = ecc b. The floor moves by V/Kx and turns by V e/Kθ; the edge at y = 0 or b moves by V/Kx ± V e (b/2)/Kθ.
 */
const accidentalTorsion: Builder = p => {
  const { a, b, h, k, m, ecc } = p, cols = [[0, 0, k, k], [a, 0, k, k], [a, b, k, k], [0, b, k, k]], base = [...cols.map(([x, y]) => weight(x, y, h, m / 4)), massSource({ D: 1 }, false)];
  const s = shearBuilding(cols, [h], base), pre = buildModel(s.els, s.sups, s.loads, 1e-6), W = m * G0, V = p.Cs * W;
  const loads = seismicFloorLoads(pre, levelMasses(pre, storyLevels(pre)), nodalMasses(pre), [V], 0, ecc, 1, 'E', 'benchmark');
  const model = mk(s.els, s.sups, [...s.loads, ...loads]), st = memo(r => storyResults(r, { dir: 0, set: 'E' })), c = model.cases.indexOf('E');
  const K = 4 * k, Kt = 4 * k * ((a / 2) ** 2 + (b / 2) ** 2), e = ecc * b, mean = V / K, turn = V * e / Kt * b / 2;
  return {
    model, options: { kind: 'static' },
    quantities: { center: r => st(r).rows[0].disp, far: r => u(r, v(0, b, h), 0, c), near: r => u(r, v(0, 0, h), 0, c), ratio: r => st(r).rows[0].torsion, Ax: r => torsionAmplification(st(r).rows[0].torsion), torsion: r => Math.abs(st(r).rows[0].T), shear: r => st(r).rows[0].V },
    // A positive eccentricity moves the force towards +Y, so the edge y = b moves more.
    reference: () => ({ center: mean, far: mean + turn, near: mean - turn, ratio: (mean + turn) / mean, Ax: Math.max(1, ((mean + turn) / mean / 1.2) ** 2), torsion: V * e, shear: V }),
  };
};

/**
 * Four-story moment frame building MC4 of NIST TN 1863-1: seismic weights 1377, 1359, 1345 and 1095 kips at 18, 32, 46 and 60 ft,
 * T = Cu Ta = 1.04 s, R = 8. Its forces come from equivalentLateralForce and are put on a shear building with the same weights.
 */
const nistElf: Builder = p => {
  const tall = p.stories === 8, hs = (tall ? [18, 32, 46, 60, 74, 88, 102, 116] : [18, 32, 46, 60]).map(x => x * FT), w = tall ? [1402, 1380, 1368, 1364, 1355, 1346, 1328, 1084] : [1377, 1359, 1345, 1095];
  const cols = [[0, 0, 4e7, 4e7], [30, 0, 4e7, 4e7], [30, 20, 4e7, 4e7], [0, 20, 4e7, 4e7]], base = [...hs.flatMap((z, i) => cols.map(([x, y]) => pointLoad(v(x, y, z), v(0, 0, -w[i] * KIP / 4), v(), 'D'))), massSource({ D: 1 }, false)];
  const s = shearBuilding(cols, hs, base), pre = buildModel(s.els, s.sups, s.loads, 1e-6), lev = levelMasses(pre, storyLevels(pre));
  const elf = equivalentLateralForce({ SDS: p.SDS, SD1: p.SD1, S1: p.S1, TL: 8, R: 8, Ie: 1, system: 0, hn: hs[hs.length - 1], Tcalc: 99 }, lev.map(l => ({ name: l.name, h: l.z, w: l.m * pre.g })));
  const loads = seismicFloorLoads(pre, lev, nodalMasses(pre), elf.rows.map(x => x.F), 0, 0, 1, 'E', 'benchmark'), model = mk(s.els, s.sups, [...s.loads, ...loads]), st = memo(r => storyResults(r, { dir: 0, set: 'E' }));
  const q: Record<string, (r: FEResult) => number> = { T: () => elf.T, Cs: () => elf.cs.Cs, V: r => st(r).rows[0].V / KIP, W: () => elf.W / KIP };
  hs.forEach((_, i) => { q[`F${i + 1}`] = r => (st(r).rows[i].V - (st(r).rows[i + 1]?.V ?? 0)) / KIP; q[`V${i + 1}`] = r => st(r).rows[i].V / KIP; });
  return { model, options: { kind: 'static' }, quantities: q };
};

/**
 * Story with leaning columns: cantilever column (lateral stiffness k = 3EI/h³) and two pin-ended bars that carry the whole gravity load P,
 * tied by the rigid floor. The bars add the stiffness −P/h, so the second-order drift is H/(k − P/h) = Δ1/(1 − θ), θ = PΔ1/(H h).
 */
const leaning: Builder = p => {
  const I = p.k * p.h ** 3 / (3 * E), top = [v(0, 0, p.h), v(6, 0, p.h), v(-6, 0, p.h)];
  const els: ElementPart[] = [beam(v(0, 0, 0), top[0], mat, sec(I), { id: 'column' }), beam(v(6, 0, 0), top[1], mat, sec(1e-6), { type: 'truss', id: 'leaning' }), beam(v(-6, 0, 0), top[2], mat, sec(1e-6), { type: 'truss', id: 'leaning' })];
  const sups = [support(v(0, 0, 0)), support(v(6, 0, 0), 'pinned'), support(v(-6, 0, 0), 'pinned'), ...top.map(t => support(t, 'uy')), diaphragm(p.h, { name: 'Floor' })];
  const loads = [pointLoad(top[1], v(0, 0, -p.P / 2), v(), 'D'), pointLoad(top[2], v(0, 0, -p.P / 2), v(), 'D'), pointLoad(top[0], v(p.H, 0, 0), v(), 'E'), ...[{ name: 'D+E', f: { D: 1, E: 1 } }].map(c => ({ k: 'load', kind: 'combo', lc: c.name, factors: c.f, summary: c.name }) as LoadPart)];
  const first = (r: FEResult): StoryResult => storyResults({ ...r, kind: 'static' }, { dir: 0, gravity: 'D', set: 'D+E' });
  return {
    model: mk(els, sups, loads), options: { kind: 'second-order', loadSet: 'D+E' },
    quantities: { drift: r => first(r).rows[0].drift, theta: r => first(r).rows[0].theta, shear: r => first(r).rows[0].V, P: r => first(r).rows[0].P },
  };
};

/**
 * Rigid floor hung from n vertical bars of length L at the radius r, loaded by W and turned by forces F at the hangers, tangential at the
 * start and then fixed in direction. A bar of length l reaches down by z = √(l² − 2r²(1 − cos ψ)). The
 * hangers resist with W r² sin ψ / z (each pulls back with W/n · c/z, chord c = 2r sin(ψ/2), lever arm r cos(ψ/2)), the forces
 * turn with n F r cos ψ, so F = W r tan ψ / (n z).
 */
const hangingFloor: Builder = p => {
  const n = Math.round(p.n), psi = p.psi * Math.PI / 180, chord2 = 2 * p.r ** 2 * (1 - Math.cos(psi));
  // The hangers stretch a little: l = L (1 + N/EA) with N = W l/(n z), solved together with l² = z² + c² by repetition.
  let z = Math.sqrt(p.L ** 2 - chord2); for (let i = 0; i < 100; i++) { const l = Math.sqrt(z * z + chord2), N = p.W * l / (n * z); z = Math.sqrt((p.L * (1 + N / (E * p.A))) ** 2 - chord2); }
  const F = p.W * p.r * Math.tan(psi) / (n * z);
  const at = (i: number, h: number) => v(p.r * Math.cos(2 * Math.PI * i / n), p.r * Math.sin(2 * Math.PI * i / n), h), bar = secGeneric('Bar', p.A, 1e-8, 1e-8, 1e-8), els: ElementPart[] = [], sups: (SupportPart | DiaphragmPart)[] = [diaphragm(0, { name: 'Floor' })], loads: LoadPart[] = [];
  for (let i = 0; i < n; i++) { els.push(beam(at(i, p.L), at(i, 0), mat, bar, { type: 'truss', id: 'hanger' })); sups.push(support(at(i, p.L), 'pinned')); const a = 2 * Math.PI * i / n; loads.push(pointLoad(at(i, 0), v(-F * Math.sin(a), F * Math.cos(a), -p.W / n), v(), 'All')); }
  return {
    model: mk(els, sups, loads), options: { kind: 'nonlinear', steps: 10 },
    quantities: { angle: r => u(r, at(1, 0), 5) * 180 / Math.PI, rise: r => u(r, at(1, 0), 2), chordX: r => u(r, at(1, 0), 0), chordY: r => u(r, at(1, 0), 1) },
    reference: () => { const a = 2 * Math.PI / n; return { angle: p.psi, rise: p.L - z, chordX: p.r * (Math.cos(a + psi) - Math.cos(a)), chordY: p.r * (Math.sin(a + psi) - Math.sin(a)) }; },
  };
};

/**
 * Rigid floor pressed together: two opposite forces F at a distance d act towards each other on a floor that only a torsional spring kθ
 * holds against rotation. Turning by ψ gives the forces the moment F d sin ψ, so the floor buckles in its plane at F d = kθ.
 */
const pressedFloor: Builder = p => {
  const els = [spring(v(0, 0, 0), v(0, 0, 1), [1e9, 1e9, 1e9, 1e9, 1e9, p.kt], { id: 'core' }), beam(v(0, 0, 1), v(p.d / 2, 0, 1), mat, sec(1e-5), { id: 'arm' }), beam(v(0, 0, 1), v(-p.d / 2, 0, 1), mat, sec(1e-5), { id: 'arm' })];
  return {
    model: mk(els, [support(v(0, 0, 0)), diaphragm(1, { name: 'Floor' })], [pointLoad(v(p.d / 2, 0, 1), v(-p.F, 0, 0)), pointLoad(v(-p.d / 2, 0, 1), v(p.F, 0, 0))]),
    options: { kind: 'buckling', modes: 1 }, quantities: { factor: r => r.modes[0].value },
  };
};

/**
 * Three-story concrete frame with an L-shaped plan, wall-like columns along x = 0 and uneven masses. The reference numbers come
 * from OpenSees (scripts/crosscheck/opensees_seismic.py): static loads, periods, and CQC of the first 12 modes with a constant Sa along X.
 */
const PLAN = [0, 6, 13].flatMap(x => [0, 5, 9].map(y => [x, y])).filter(([x, y]) => !(x === 13 && y === 9));
const openseesBuilding: Builder = p => {
  const c = material('Concrete without mass', 30e9, 0.2, 0, 30e6, 0, 12.5e9), col = secGeneric('Column', 0.16, 2.133e-3, 2.133e-3, 3.6e-3), wall = secGeneric('Wall-like column', 0.36, 2.7e-3, 4.32e-2, 9e-3), bm = secGeneric('Beam', 0.15, 3.125e-3, 1.125e-3, 2.8e-3), z = [0, 4, 7.2, 10.4], has = (x: number, y: number) => PLAN.some(q => q[0] === x && q[1] === y);
  const els: ElementPart[] = [], loads: LoadPart[] = [];
  for (let k = 0; k < 3; k++) {
    for (const [x, y] of PLAN) els.push(beam(v(x, y, z[k]), v(x, y, z[k + 1]), c, x === 0 ? wall : col, { id: 'column' }));
    for (const y of [0, 5, 9]) for (const [a, b] of [[0, 6], [6, 13]]) if (has(a, y) && has(b, y)) els.push(beam(v(a, y, z[k + 1]), v(b, y, z[k + 1]), c, bm, { id: 'beam x' }));
    for (const x of [0, 6, 13]) for (const [a, b] of [[0, 5], [5, 9]]) if (has(x, a) && has(x, b)) els.push(beam(v(x, a, z[k + 1]), v(x, b, z[k + 1]), c, bm, { id: 'beam y' }));
    for (const [x, y] of PLAN) loads.push(weight(x, y, z[k + 1], 9000 + 400 * x + 700 * y + 1500 * k));
    loads.push(pointLoad(v(0, 0, z[k + 1]), v(60e3 + 30e3 * k, 0, 0), v(), 'E'));
  }
  loads.push(pointLoad(v(13, 0, 10.4), v(0, 40e3, 0), v(), 'E'), { k: 'load', kind: 'combo', lc: 'D+E', factors: { D: 1, E: 1 }, summary: 'D+E' }, massSource({ D: 1 }, false));
  const sups = [...PLAN.map(([x, y]) => support(v(x, y, 0))), ...[1, 2, 3].map(k => diaphragm(z[k], { name: `Floor ${k}` }))], roof = v(13, 0, 10.4), low = v(13, 0, 7.2), foot = v(0, 0, 0);
  const cqcOf = (r: FEResult, f: (i: number) => number) => { const m = r.spectrum!.modes; let s = 0; for (let i = 0; i < m.length; i++) for (let j = 0; j < m.length; j++) { const q = m[i].T / m[j].T, z2 = 0.0025; s += 8 * z2 * (1 + q) * q ** 1.5 / ((1 - q * q) ** 2 + 4 * z2 * q * (1 + q) ** 2) * f(i + 1) * f(j + 1); } return Math.sqrt(s); };
  const set = (r: FEResult) => r.cases.findIndex(x => x.name === 'D+E'), st = memo(r => storyResults(r, { dir: 0 }));
  const quantities: Record<string, (r: FEResult) => number> = {
    ux: r => u(r, roof, 0, set(r)), uy: r => u(r, roof, 1, set(r)), rz: r => u(r, roof, 5, set(r)), uz: r => u(r, roof, 2, set(r)),
    Fy: r => r.cases[set(r)].reactions[6 * nearestNode(r.model, foot) + 1], Mx: r => r.cases[set(r)].reactions[6 * nearestNode(r.model, foot) + 3], Fz: r => r.cases[set(r)].reactions[6 * nearestNode(r.model, foot) + 2],
    cqcUx: r => u(r, roof, 0), cqcUy: r => u(r, roof, 1), cqcDx: r => cqcOf(r, i => u(r, roof, 0, i) - u(r, low, 0, i)), cqcDy: r => cqcOf(r, i => u(r, roof, 1, i) - u(r, low, 1, i)), cqcV: r => r.spectrum!.baseShear, cqcMx: r => r.cases[0].reactions[6 * nearestNode(r.model, foot) + 3], storyV: r => st(r).rows[0].V,
  };
  for (let i = 0; i < 6; i++) quantities[`T${i + 1}`] = r => r.spectrum!.modes[i].T;
  return { model: mk(els, sups, loads), options: p.spectrum ? { kind: 'spectrum', table: [[0, 0.35], [100, 0.35]], direction: 'x', modes: 12, combination: 'CQC', damping: 0.05 } : { kind: 'static' }, quantities };
};

/** Wind on a shear building by the directional procedure; the pressures are read from windLoads, the shears from the static result. */
const wind: Builder = p => {
  const hs = Array.from({ length: Math.round(p.N) }, (_, i) => (i + 1) * p.hs * FT), B = p.B * FT, L = p.Lw * FT, cols = [[0, 0, 4e7, 4e7], [L, 0, 4e7, 4e7], [L, B, 4e7, 4e7], [0, B, 4e7, 4e7]];
  const q = { edition: '7-22' as const, V: p.V * 0.44704, exposure: 'B' as const, Kzt: 1, Kd: 0.85, Ke: 1, G: 0.85, GCpi: 0.18, B, L, h: hs[hs.length - 1] }, w = windLoads(q, hs.map((z, i) => ({ name: `Floor ${i + 1}`, z })));
  const s = shearBuilding(cols, hs, w.rows.map((x, i) => pointLoad(v(0, 0, hs[i]), v(x.F, 0, 0), v(0, 0, -x.F * B / 2), 'W'))), model = mk(s.els, s.sups, s.loads), st = memo(r => storyResults(r, { dir: 0 }));
  const quantities: Record<string, (r: FEResult) => number> = { baseShear: r => st(r).rows[0].V / KIP, baseMoment: r => st(r).rows[0].M / (KIP * FT), twist: r => u(r, v(0, 0, hs[0]), 5), qh: () => w.qh / PSF };
  // Published example, Kz and qz at heights in ft.
  for (const z of [142.5, 95, 57, 19, 9.5]) { quantities[`Kz${z}`] = () => exposureKz('7-22', 'B', z * FT); quantities[`qz${z}`] = () => 0.00256 * exposureKz('7-22', 'B', z * FT) * 105 ** 2; }
  // Published wall pressures: V = 107 mph, Exposure B, mean roof height 25 ft, with positive internal pressure.
  const e = windLoads({ ...q, V: 107 * 0.44704, B: 40 * FT, L: 32 * FT, h: 25 * FT }, [{ name: 'Roof', z: 25 * FT }]);
  quantities.windward15 = () => (0.00256 * exposureKz('7-22', 'B', 15 * FT) * 107 ** 2 * 0.85 * 0.85 * 0.8) - e.internal / PSF; quantities.leeward = () => (e.leeward - e.internal) / PSF; quantities.side = () => (e.side - e.internal) / PSF;
  return {
    model, options: { kind: 'static' }, quantities,
    // Integral of the wall pressure over the strips by Simpson's rule with 20000 steps, from the formulas of Table 26.10-1.
    reference: () => {
      const Kz = (z: number) => 2.41 * (Math.max(z, 15) / 3280) ** (2 / 7.5), H = p.N * p.hs, qk = 0.00256 * p.V ** 2 * 0.85 * 0.85, LB = p.Lw / p.B, Cl = LB <= 1 ? 0.5 : LB <= 2 ? 0.5 - 0.2 * (LB - 1) : LB <= 4 ? 0.3 - 0.05 * (LB - 2) : 0.2, pr = (z: number) => qk * (0.8 * Kz(z) + Cl * Kz(H)) * p.B / 1000;
      const int = (f: (z: number) => number, a: number, b: number) => { const n = 20000, d = (b - a) / n; let t = f(a) + f(b); for (let i = 1; i < n; i++) t += (i % 2 ? 4 : 2) * f(a + i * d); return t * d / 3; };
      let V = 0, M = 0; for (let i = 1; i <= p.N; i++) { const F = int(pr, (i - 0.5) * p.hs, i === p.N ? H : (i + 0.5) * p.hs); V += F; M += F * i * p.hs; }
      return { baseShear: V, baseMoment: M };
    },
  };
};
Object.assign(BUILDERS, { eccentricStory, uniformShear, accidentalTorsion, nistElf, leaning, hangingFloor, pressedFloor, openseesBuilding, wind });
export type { FEModel };
