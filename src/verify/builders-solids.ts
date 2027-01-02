/**
 * Benchmark builders: solid elements and staged construction with creep and shrinkage. Expected values are exact
 * solutions of elasticity, beam theory or linear viscoelasticity, derived in the comments, or published values.
 */
import { v, V3, lerp } from '../geom/vec';
import { material, secRect, secGeneric, ElementPart, SupportPart, LoadPart, Material } from '../fe/model';
import { solid, solidBox, quadraticTet, facePressure, beam, beamChain, support, pointLoad, lineLoad, gravityLoad, tempLoad } from '../fe/parts';
import { solidNodalValues, solidSlots, SolidQuantity } from '../fe/solid';
import { creepFunctions, CreepLaw } from '../fe/creep';
import { memberForces, nearestNode } from '../fe/post';
import type { StageDef } from '../fe/staged';
import type { FEResult } from '../fe/system';
import { BUILDERS, mk } from './builders';
import type { Builder, Params } from './builders';

const P3 = (a: number[]): V3 => v(a[0], a[1], a[2]);
const uAt = (r: FEResult, p: V3, d: number, c = 0) => r.cases[c].u[6 * nearestNode(r.model, p) + d];
/** Averaged nodal value of a stress quantity at a point. */
const sAt = (r: FEResult, p: V3, q: SolidQuantity, c = 0) => { const n = nearestNode(r.model, p); return solidNodalValues(r.model, r.cases[c], q)[Array.from(solidSlots(r.model).node).indexOf(n)]; };
/** All different corner points of a list of solids. */
export function pointsOf(els: ElementPart[]): V3[] {
  const seen = new Map<string, V3>();
  for (const e of els) if (e.kind === 'solid') for (const p of e.pts) seen.set([p.x, p.y, p.z].map(x => Math.round(x * 1e7)).join(), p);
  return [...seen.values()];
}
/** Split of a hexahedron: 2 wedges (type 6) or 6 tetrahedra along the diagonal 0–6 (types 4 and 10). Neighbors in a structured mesh match. */
const TETS = [[0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6], [0, 5, 1, 6]], WEDGES = [[0, 1, 2, 4, 5, 6], [0, 2, 3, 4, 6, 7]];
export function splitHexes(els: ElementPart[], type: number): ElementPart[] {
  if (type === 8) return els;
  return els.flatMap((e): ElementPart[] => (e.kind !== 'solid' ? [e] : (type === 6 ? WEDGES : TETS).map(t => { const p = t.map(i => e.pts[i]); return solid(type === 10 ? quadraticTet(p) : p, e.mat, e.id); })));
}

// ---- patch test ---------------------------------------------------------------------------
const INNER = [[0.249, 0.342, 0.192], [0.826, 0.288, 0.288], [0.850, 0.649, 0.263], [0.273, 0.750, 0.230], [0.320, 0.186, 0.643], [0.677, 0.305, 0.683], [0.788, 0.693, 0.644], [0.165, 0.745, 0.702]].map(P3);
const OUTER = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map(P3);
const QUADS = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
/**
 * Seven distorted hexahedra in a unit cube (MacNeal and Harder 1985), or a 3 x 3 x 3 grid with displaced inner nodes split
 * into wedges or tetrahedra. The boundary follows u = 1e-3 (2x + y + z)/2, v = 1e-3 (x + 2y + z)/2, w = 1e-3 (x + y + 2z)/2:
 * all six strains are 1e-3, so with E = 1e6 and ν = 0.25 (λ = μ = 4e5) the stresses are 3λε + 2με = 2000 and με = 400.
 */
const solidPatch: Builder = p => {
  const m = material('Patch', p.E ?? 1e6, p.nu ?? 0.25, 0, 0, 0), type = p.type ?? 8;
  let els: ElementPart[];
  if (type === 8) els = [solid(INNER, m), ...QUADS.map(f => solid([...f.map(i => INNER[i]), ...f.map(i => OUTER[i])], m))];
  else {
    const shift = (q: V3) => { const g = [q.x, q.y, q.z], k = g.map(x => (x > 1e-9 && x < 1 - 1e-9 ? 1 : 0)), i = Math.round(3 * q.x) + 4 * Math.round(3 * q.y) + 16 * Math.round(3 * q.z); return v(q.x + k[0] * 0.09 * Math.sin(5 * i), q.y + k[1] * 0.09 * Math.sin(7 * i + 1), q.z + k[2] * 0.09 * Math.sin(11 * i + 2)); };
    els = splitHexes(solidBox(OUTER, [3, 3, 3], m).map(e => solid(e.pts.map(shift), m)), type);
  }
  const f = (q: V3) => [1e-3 * (2 * q.x + q.y + q.z) / 2, 1e-3 * (q.x + 2 * q.y + q.z) / 2, 1e-3 * (q.x + q.y + 2 * q.z) / 2];
  const edge = pointsOf(els).filter(q => [q.x, q.y, q.z].some(x => x < 1e-9 || x > 1 - 1e-9)), normal = 3 * 0.4e6 * 1e-3 + 2 * 0.4e6 * 1e-3;
  const worst = (r: FEResult, first: number, ref: number) => { let w = ref; for (const a of [r.cases[0].solidS!, r.cases[0].solidN!]) for (let i = 0; i < a.length; i++) if (Math.floor(i % 6 / 3) === first && Math.abs(a[i] - ref) > Math.abs(w - ref)) w = a[i]; return w; };
  return {
    model: mk(els, edge.map(q => support(q, 'ux uy uz', { disp: [...f(q), 0, 0, 0] })), [], 1e-7), options: { kind: 'static' },
    quantities: {
      normal: r => worst(r, 0, normal), shear: r => worst(r, 1, 400),
      displacement: r => { let e = 0; for (let n = 0; n < r.model.nodes.length / 3; n++) f(P3(r.model.nodes.slice(3 * n, 3 * n + 3))).forEach((x, d) => { e = Math.max(e, Math.abs(r.cases[0].u[6 * n + d] - x)); }); return e / 2e-3; },
    },
  };
};

// ---- exact solutions with a linear stress field --------------------------------------------------
/**
 * Prismatic bar a x a x L hanging from its top, under its own weight (Timoshenko and Goodier, Theory of Elasticity): σz = ρ g z with z from the
 * lower end, all other stresses zero, w = ρg/(2E) [z² − L² + ν(x² + y²)], u = −νρg x z/E, v = −νρg y z/E. The top face gets these displacements.
 */
const solidHanging: Builder = p => {
  const { a, L, E, nu, rho } = p, g = 9.80665 * rho, m = material('Bar', E, nu, rho, 0, 0), n = p.n ?? 2, h = a / 2;
  const f = (q: V3) => [-nu * g * q.x * q.z / E, -nu * g * q.y * q.z / E, g / (2 * E) * (q.z * q.z - L * L + nu * (q.x * q.x + q.y * q.y))];
  const els = splitHexes(solidBox([v(-h, -h, 0), v(h, -h, 0), v(h, h, 0), v(-h, h, 0), v(-h, -h, L), v(h, -h, L), v(h, h, L), v(-h, h, L)], [n, n, 2 * n], m), p.type ?? 8);
  return {
    model: mk(els, pointsOf(els).filter(q => q.z > L - 1e-9).map(q => support(q, 'ux uy uz', { disp: [...f(q), 0, 0, 0] })), [gravityLoad(v(0, 0, -1), 'DL')]), options: { kind: 'static' },
    quantities: {
      bottom: r => uAt(r, v(0, 0, 0), 2), corner: r => uAt(r, v(h, h, 0), 2), side: r => uAt(r, v(h, 0, L / 2), 0),
      stress: r => { let w = 0; r.model.solids!.forEach((s, e) => { const z = s.n.reduce((q, i) => q + r.model.nodes[3 * i + 2], 0) / s.n.length; w = Math.max(w, Math.abs(r.cases[0].solidS![6 * e + 2] / (g * L) - z / L)); }); return w; },
      reaction: r => r.cases[0].equilibrium.reactions[2],
    },
  };
};
/**
 * Pure bending of a block by linearly varying end stresses σx = σ0 z/c: with M = σ0 I/c the exact displacements are quadratic,
 * w = −M/(2EI) [x² + ν(z² − y²)], u = M x z/(EI), v = −νM y z/(EI). One element over the depth reproduces them.
 */
const solidBending: Builder = p => {
  const { L, b, h, E, nu, s0 } = p, m = material('Block', E, nu, 0, 0, 0), n = p.n ?? 4, c = h / 2, F = s0 * b * c / 3;
  const els = solidBox([v(0, -b / 2, -c), v(L, -b / 2, -c), v(L, b / 2, -c), v(0, b / 2, -c), v(0, -b / 2, c), v(L, -b / 2, c), v(L, b / 2, c), v(0, b / 2, c)], [n, 2, 1], m), pts = pointsOf(els);
  const sups = pts.filter(q => q.x < 1e-9).map(q => support(q, `ux${Math.abs(q.y) < 1e-9 ? ' uy' : ''}${Math.abs(q.y) < 1e-9 && q.z < 0 ? ' uz' : ''}`));
  const loads: LoadPart[] = pts.filter(q => q.x > L - 1e-9).map(q => pointLoad(q, v(Math.sign(q.z) * F * (Math.abs(q.y) < 1e-9 ? 0.5 : 0.25), 0, 0)));
  return {
    model: mk(els, sups, loads), options: { kind: 'static' },
    quantities: { tip: r => uAt(r, v(L, 0, -c), 2), top: r => sAt(r, v(L / 2, 0, c), 'sxx'), bottom: r => sAt(r, v(L / 2, 0, -c), 'sxx'), other: r => { let w = 0; r.cases[0].solidN!.forEach((x, i) => { if (i % 6) w = Math.max(w, Math.abs(x)); }); return w / s0; } },
  };
};

// ---- slender beams ---------------------------------------------------------------------------------
/** Average displacement of the nodes at the loaded end. */
const endMean = (r: FEResult, on: (q: V3) => boolean, d: number) => { let s = 0, n = 0; for (let i = 0; i < r.model.nodes.length / 3; i++) if (on(P3(r.model.nodes.slice(3 * i, 3 * i + 3)))) { s += r.cases[0].u[6 * i + d]; n++; } return s / n; };
/** Straight cantilever 6 x 0.2 x 0.1 of MacNeal and Harder (1985) with unit end force: dir 0 extension, 2 in the 0.2 deep plane, 1 across it. */
const solidCantilever: Builder = p => {
  const m = material('Beam', 1e7, 0.3, 0, 0, 0), n = p.n ?? 12, L = 6, d = p.dir ?? 2, dir = [v(1, 0, 0), v(0, 1, 0), v(0, 0, 1)][d];
  const els = solidBox([v(0, 0, 0), v(L, 0, 0), v(L, 0.1, 0), v(0, 0.1, 0), v(0, 0, 0.2), v(L, 0, 0.2), v(L, 0.1, 0.2), v(0, 0.1, 0.2)], [n, p.k ?? 1, p.k ?? 1], m);
  return { model: mk(els, pointsOf(els).filter(q => q.x < 1e-9).map(q => support(q, 'ux uy uz')), [facePressure(v(L, 0.05, 0.1), 1 / 0.02, { dir })]), options: { kind: 'static' }, quantities: { tip: r => endMean(r, q => q.x > L - 1e-9, d) } };
};
/**
 * Curved cantilever (quarter ring, radii 4.12 and 4.32, thickness 0.1) of MacNeal and Harder (1985) with a radial unit force at
 * the free end. Reference: the plane stress solution of Golovin for a curved bar bent by an end force (Timoshenko and Goodier),
 * δ = P π (a² + b²) / {E t [(a² + b²) ln(b/a) − (b² − a²)]}.
 */
const solidRing: Builder = p => {
  const m = material('Ring', 1e7, 0.25, 0, 0, 0), n = p.n ?? 24, k = p.k ?? 1, a = 4.12, b = 4.32, t = 0.1, els: ElementPart[] = [];
  const X = (i: number, j: number, z: number) => { const f = Math.PI / 2 * i / n, r = a + (b - a) * j / k; return v(r * Math.sin(f), z, r * Math.cos(f)); };
  for (let i = 0; i < n; i++) for (let j = 0; j < k; j++) els.push(solid([X(i, j, 0), X(i + 1, j, 0), X(i + 1, j, t), X(i, j, t), X(i, j + 1, 0), X(i + 1, j + 1, 0), X(i + 1, j + 1, t), X(i, j + 1, t)], m));
  return {
    model: mk(els, pointsOf(els).filter(q => q.x < 1e-9).map(q => support(q, 'ux uy uz')), [facePressure(v((a + b) / 2, t / 2, 0), 1 / ((b - a) * t), { dir: v(1, 0, 0) })]), options: { kind: 'static' },
    quantities: { tip: r => endMean(r, q => Math.abs(q.z) < 1e-9 && q.x > 1, 0) }, reference: () => ({ tip: Math.PI * (a * a + b * b) / (1e7 * t * ((a * a + b * b) * Math.log(b / a) - (b * b - a * a))) }),
  };
};
/** Twisted cantilever of MacNeal and Harder (1985): length 12, width 1.1, depth 0.32, twisted by 90° from root to tip, unit end force along the width (dir 2) or the depth (dir 1) of the tip. */
const solidTwisted: Builder = p => {
  const m = material('Twisted', 29e6, 0.22, 0, 0, 0), n = p.n ?? 24, kw = 4, kt = 2, L = 12, w = 1.1, t = 0.32, els: ElementPart[] = [], d = p.dir ?? 2;
  // The tip has its width along Z, the root along Y.
  const X = (i: number, j: number, k: number) => { const f = Math.PI / 2 * (i / n - 1), y = t * (k / kt - 0.5), z = w * (j / kw - 0.5); return v(L * i / n, y * Math.cos(f) - z * Math.sin(f), y * Math.sin(f) + z * Math.cos(f)); };
  for (let i = 0; i < n; i++) for (let j = 0; j < kw; j++) for (let k = 0; k < kt; k++) els.push(solid([X(i, j, k), X(i + 1, j, k), X(i + 1, j, k + 1), X(i, j, k + 1), X(i, j + 1, k), X(i + 1, j + 1, k), X(i + 1, j + 1, k + 1), X(i, j + 1, k + 1)], m));
  return { model: mk(els, pointsOf(els).filter(q => q.x < 1e-9).map(q => support(q, 'ux uy uz')), [facePressure(v(L, 0, 0), 1 / (w * t), { dir: d === 2 ? v(0, 0, 1) : v(0, 1, 0) })]), options: { kind: 'static' }, quantities: { tip: r => endMean(r, q => q.x > L - 1e-9, d) } };
};

// ---- thick cylinder --------------------------------------------------------------------------------
/** Lamé: quarter of a thick cylinder (radii a, b) under inner pressure p in plane strain. u(a) = (1 + ν) a p [(1 − 2ν) a² + b²] / [E (b² − a²)]; at r = a: σθ = p (b² + a²)/(b² − a²), σr = −p, σz = ν (σr + σθ). */
const solidLame: Builder = p => {
  const { a, b, E, nu } = p, m = material('Cylinder', E, nu, 0, 0, 0), nr = p.nr ?? 10, nt = p.nt ?? 12, els: ElementPart[] = [], X = (i: number, j: number, z: number) => { const r = a * (b / a) ** (i / nr), f = Math.PI / 2 * j / nt; return v(j === nt ? 0 : r * Math.cos(f), j === 0 ? 0 : r * Math.sin(f), z); };
  for (let i = 0; i < nr; i++) for (let j = 0; j < nt; j++) els.push(solid([0, 1].flatMap(z => [X(i, j, z), X(i + 1, j, z), X(i + 1, j + 1, z), X(i, j + 1, z)]), m));
  const sups = pointsOf(els).map(q => support(q, `uz${q.y === 0 ? ' uy' : ''}${q.x === 0 ? ' ux' : ''}`)), q0 = v(a, 0, 0);
  return { model: mk(els, sups, [facePressure(X(0, nt / 2, 0.5), p.p)]), options: { kind: 'static' }, quantities: { u: r => uAt(r, q0, 0), hoop: r => sAt(r, q0, 'syy'), radial: r => sAt(r, q0, 'sxx'), axial: r => sAt(r, q0, 'szz') } };
};

// ---- modes, buckling, temperature ---------------------------------------------------------------------
/** Matrix exponential by scaling and squaring. */
function expm(A: number[][]): number[][] {
  const mul = (X: number[][], Y: number[][]) => X.map(r => Y[0].map((_, j) => r.reduce((s, x, k) => s + x * Y[k][j], 0))), I: number[][] = A.map((_, i) => A.map((_q, j) => (i === j ? 1 : 0)));
  let sc = 0, nrm = Math.max(...A.map(r => r.reduce((s, x) => s + Math.abs(x), 0))); while (nrm > 0.5) { nrm /= 2; sc++; }
  const B = A.map(r => r.map(x => x / 2 ** sc)); let T = I, S = I.map(r => [...r]);
  for (let k = 1; k <= 18; k++) { T = mul(T, B).map(r => r.map(x => x / k)); S = S.map((r, i) => r.map((x, j) => x + T[i][j])); }
  for (let k = 0; k < sc; k++) S = mul(S, S);
  return S;
}
/** Frequencies [Hz] of a Timoshenko cantilever: zeros of the end condition M = V = 0 from the exact transfer matrix of w' = θ + V/S, θ' = M/EI, M' = −V − ρIω²θ, V' = −ρAω²w. */
export function timoshenkoCantilever(EI: number, S: number, rhoA: number, rhoI: number, L: number, count: number): number[] {
  const D = (w: number) => { const l = L, T = expm([[0, l, 0, l / S], [0, 0, l / EI, 0], [0, -rhoI * w * w * l, 0, -l], [-rhoA * w * w * l, 0, 0, 0]]); return T[2][2] * T[3][3] - T[2][3] * T[3][2]; };
  const out: number[] = [], w1 = 3.516 / L ** 2 * Math.sqrt(EI / rhoA); let a = 0.02 * w1, fa = D(a);
  while (out.length < count) { const b = a + 0.05 * w1, fb = D(b); if (fa * fb < 0) { let lo = a, hi = b; for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (D(lo) * D(mid) <= 0) hi = mid; else lo = mid; } out.push((lo + hi) / 4 / Math.PI); } a = b; fa = fb; }
  return out;
}
/** Free vibration of a cantilever b x h x L in hexahedra (ν = 0, so that the clamped end adds no lateral restraint). */
const solidModes: Builder = p => {
  const { L, b, h, E, rho } = p, m = material('Beam', E, 0, rho, 0, 0), n = p.n ?? 20, els = solidBox([v(0, 0, 0), v(L, 0, 0), v(L, b, 0), v(0, b, 0), v(0, 0, h), v(L, 0, h), v(L, b, h), v(0, b, h)], [n, 2, 2], m);
  const near = (r: FEResult, f: number) => r.modes.reduce((a, x) => (Math.abs(x.value - f) < Math.abs(a - f) ? x.value : a), Infinity), A = b * h;
  const strong = () => timoshenkoCantilever(E * b * h ** 3 / 12, 5 / 6 * E / 2 * A, rho * A, rho * b * h ** 3 / 12, L, 2), weak = () => timoshenkoCantilever(E * h * b ** 3 / 12, 5 / 6 * E / 2 * A, rho * A, rho * h * b ** 3 / 12, L, 2);
  // Extension of a clamped bar: f = √(E/ρ)/(4L), exact for ν = 0.
  const ax = Math.sqrt(E / rho) / (4 * L);
  return {
    model: mk(els, pointsOf(els).filter(q => q.x < 1e-9).map(q => support(q, 'ux uy uz')), []), options: { kind: 'modal', modes: Math.round(p.modes ?? 8), consistentMass: p.lumped !== 1 },
    quantities: { weak1: r => near(r, weak()[0]), strong1: r => near(r, strong()[0]), weak2: r => near(r, weak()[1]), axial: r => near(r, ax) }, reference: () => ({ weak1: weak()[0], strong1: strong()[0], weak2: weak()[1], axial: ax }),
  };
};
/** Cantilever column of hexahedra under a uniform end pressure p = P/A: Euler load π²EI/(4L²) with the shear correction of Engesser, P = PE/(1 + PE/(5/6 GA)). */
const solidColumn: Builder = p => {
  const { L, b, h, E } = p, m = material('Column', E, 0, 0, 0, 0), n = p.n ?? 20, P = p.P ?? 1e6, els = solidBox([v(0, 0, 0), v(b, 0, 0), v(b, h, 0), v(0, h, 0), v(0, 0, L), v(b, 0, L), v(b, h, L), v(0, h, L)], [1, 1, n], m), S = 5 / 6 * E / 2 * b * h;
  const load: LoadPart[] = [facePressure(v(b / 2, h / 2, L), P / (b * h), { lc: 'P' }), facePressure(v(b, h / 2, L), 1, { lc: 'P' })].slice(0, 1);
  const pe = (I: number) => { const e = Math.PI ** 2 * E * I / (4 * L * L); return e / (1 + e / S) / P; };
  return { model: mk(els, pointsOf(els).filter(q => q.z < 1e-9).map(q => support(q, 'ux uy uz')), load), options: { kind: 'buckling', modes: 2 }, quantities: { weak: r => r.modes[0].value, strong: r => r.modes[1].value }, reference: () => ({ weak: pe(h * b ** 3 / 12), strong: pe(b * h ** 3 / 12) }) };
};
/** Block warmed by ΔT: held = 0 free (u = αΔT x), 1 held along X only (σx = −EαΔT), 3 held in all directions (σ = −EαΔT/(1 − 2ν)). The mesh is distorted inside. */
const solidThermal: Builder = p => {
  const m = material('Block', p.E, p.nu, 0, 0, p.alpha), els: ElementPart[] = [solid(INNER, m), ...QUADS.map(f => solid([...f.map(i => INNER[i]), ...f.map(i => OUTER[i])], m))], held = p.held ?? 1;
  const sups = OUTER.map(q => support(q, [q.x === 0 || held >= 1 ? 'ux' : '', q.y === 0 || held === 3 ? 'uy' : '', q.z === 0 || held === 3 ? 'uz' : ''].filter(Boolean).join(' '))).filter(s => s.fix.some(Boolean));
  return { model: mk(els, sups, [tempLoad(p.dT)]), options: { kind: 'static' }, quantities: { sx: r => r.cases[0].solidS![0], sy: r => r.cases[0].solidS![1], uy: r => uAt(r, v(1, 1, 1), 1), ux: r => uAt(r, v(1, 1, 1), 0) } };
};

// ==================================================================== staged construction
const stage = (name: string, o: Partial<StageDef> = {}): StageDef => ({ name, days: 0, add: [], remove: [], supAdd: [], supRemove: [], loads: [], unload: [], age: 28, ...o });
const put = (...n: string[]) => n.map(name => ({ name, factor: 1 }));
const concrete = (p: Params, creep?: CreepLaw): Material => ({ ...material('Concrete', p.E ?? 30e9, 0.2, 0, 30e6, 1e-5), ...(creep ? { creep } : {}) });
const rate = (p: Params, sh = 0): CreepLaw => ({ t: 'rate', phi: p.phi, tau: p.tau ?? 200, sh });
/** Growth of the creep coefficient of the rate-of-creep law between two ages. */
const dPhi = (p: Params, t0: number, t: number) => p.phi * (Math.exp(-t0 / (p.tau ?? 200)) - Math.exp(-t / (p.tau ?? 200)));
const endCase = (r: FEResult) => r.cases.length - 1;
const M = (r: FEResult, e: number, x: number, c: number) => memberForces(r.model, r.cases[c], e, x)[4];
const XZ = 'uy rx rz';
/**
 * Two simple spans L under the dead load g, then a joint of length c between their bearings, then a load q on everything.
 * After the joint is placed its moment is zero; q acts on the continuous beam L–c–L, for which the three-moment equation with
 * M at both inner supports gives 2(L + c) M + c M = −q (L³ + c³)/4. With creep by the rate-of-creep law and all concrete of one age,
 * the moments move toward those of g on the continuous beam: M(t) = M₀ (1 − e^−φ) (Dischinger 1937), φ = the creep after the joint.
 */
const stagedJoin: Builder = p => {
  const { L, c, g, q } = p, creep = p.phi > 0 ? rate(p) : undefined, m = concrete(p, creep), s = secRect(0.5, 1.2), n = 4, xs = [0, L, L + c, 2 * L + c], w = (x: number) => v(0, 0, -x);
  const els = [...beamChain(v(0, 0, 0), v(L, 0, 0), n, m, s, { id: 'A' }), ...beamChain(v(L + c, 0, 0), v(2 * L + c, 0, 0), n, m, s, { id: 'B' }), beam(v(L, 0, 0), v(L + c, 0, 0), m, s, { id: 'J' })];
  const sups = xs.map((x, i) => support(v(x, 0, 0), i === 0 || i === 2 ? 'ux uy uz rx rz' : 'uy uz rx rz')), J = 2 * n, d1 = p.d1 ?? 0, age = p.age ?? 28;
  const stages = [stage('Spans', { add: ['A', 'B'], loads: put('G'), days: d1, age }), stage('Joint', { add: ['J'], days: p.d2 ?? 0, age: age + d1 }), ...(q ? [stage('Service', { loads: put('Q') })] : [])];
  return {
    model: mk(els, sups, [lineLoad(w(g), w(g), { ids: ['A', 'B'], lc: 'G' }), lineLoad(w(q || 1), w(q || 1), { lc: 'Q' })]), options: { kind: 'staged', stages, stepsPerDecade: p.k ?? 24 },
    quantities: {
      joint: r => M(r, J, 0, r.staged!.stages[1].first), mid: r => M(r, n / 2, 0, r.staged!.stages[1].first), service: r => M(r, J, 0, endCase(r)), midService: r => M(r, n / 2, 0, endCase(r)),
      crept: r => M(r, J, 0, r.staged!.stages[1].last), rotation: r => r.cases[r.staged!.stages[0].last].u[6 * nearestNode(r.model, v(L, 0, 0)) + 4],
    },
    reference: () => ({ crept: -g * L ** 3 / (4 * (2 * L + 3 * c)) * (1 - Math.exp(-dPhi(p, age + d1, age + d1 + (p.d2 ?? 0)))) }),
  };
};
/** Beam of span L with a prop at midspan. mode 0: built on the prop with the load w, then the prop is taken away; mode 1: loaded, then the prop is set (no force), then loaded by w again. */
const stagedProp: Builder = p => {
  const { L, w } = p, m = concrete(p), s = secRect(0.3, 0.6), els = beamChain(v(0, 0, 0), v(L, 0, 0), 4, m, s, { id: 'Beam' }), mid = v(L / 2, 0, 0), P = [[L / 2, 0, 0]];
  const sups = [support(v(0, 0, 0), `ux uz ${XZ}`), support(v(L, 0, 0), `uz ${XZ}`), support(mid, 'uz')], ld = (lc: string) => lineLoad(v(0, 0, -w), v(0, 0, -w), { lc });
  const stages = p.mode === 1 ? [stage('Beam', { add: ['Beam'], loads: put('W1') }), stage('Prop', { supAdd: P }), stage('Load', { loads: put('W2') })] : [stage('On prop', { add: ['Beam'], loads: put('W1') }), stage('Prop away', { supRemove: P })];
  return { model: mk(els, sups, [ld('W1'), ld('W2')]), options: { kind: 'staged', stages }, quantities: { first: r => M(r, 2, 0, 0), last: r => M(r, 2, 0, endCase(r)), deflection: r => uAt(r, mid, 2, endCase(r)), prop: r => r.cases[endCase(r)].reactions[6 * nearestNode(r.model, mid) + 2], propNew: r => r.cases[1].reactions[6 * nearestNode(r.model, mid) + 2] } };
};
/**
 * Column of n stories (height h) built story by story, with the floor load P put on each level when it is built. With new
 * levels set at their drawn height, level i moves only by the loads that come after it: u_i = −(n − i + 1) i P h/(EA), largest at
 * mid-height. If new levels follow the shortening below them (tangent = 1) the result is that of one step: −Σ_m min(m, i) P h/(EA).
 */
const stagedStories: Builder = p => {
  const n = Math.round(p.n), m = concrete(p), s = secRect(0.6, 0.6), els: ElementPart[] = [], loads: LoadPart[] = [], stages: StageDef[] = [];
  for (let i = 1; i <= n; i++) { els.push(beam(v(0, 0, (i - 1) * p.h), v(0, 0, i * p.h), m, s, { id: `C${i}` })); loads.push(pointLoad(v(0, 0, i * p.h), v(0, 0, -p.P), v(), `P${i}`)); stages.push(stage(`Level ${i}`, { add: [`C${i}`], loads: put(`P${i}`) })); }
  const at = (r: FEResult, i: number) => uAt(r, v(0, 0, i * p.h), 2, endCase(r));
  return { model: mk(els, [support(v(0, 0, 0), 'fixed')], loads), options: { kind: 'staged', stages, tangent: p.tangent === 1 }, quantities: { half: r => at(r, n / 2), top: r => at(r, n), base: r => -memberForces(r.model, r.cases[endCase(r)], 0, 0)[0] } };
};
/** Two bars side by side carry P1; bar B comes second, then P2; then bar A is taken away: B carries P1 + P2. */
const stagedRemove: Builder = p => {
  const m = concrete(p), a = secRect(0.3, 0.3), b = secRect(0.2, 0.3), top = v(0, 0, p.L), els = [beam(v(0, 0, 0), top, m, a, { id: 'A', type: 'truss' }), beam(v(0, 0, 0), lerp(v(), top, 0.5), m, b, { id: 'B', type: 'truss' }), beam(lerp(v(), top, 0.5), top, m, b, { id: 'B', type: 'truss' })];
  const stages = [stage('A', { add: ['A'], loads: put('P1') }), stage('B', { add: ['B'] }), stage('Load', { loads: put('P2') }), stage('A away', { remove: ['A'] })], load = (P: number, lc: string) => pointLoad(top, v(0, 0, -P), v(), lc);
  return { model: mk(els, [support(v(0, 0, 0), 'fixed'), support(v(0, 0, p.L / 2), 'ux uy'), support(top, 'ux uy')], [load(p.P1, 'P1'), load(p.P2, 'P2')]), options: { kind: 'staged', stages }, quantities: { inB: r => memberForces(r.model, r.cases[2], 1, 0)[0], after: r => memberForces(r.model, r.cases[3], 1, 0)[0], u: r => uAt(r, top, 2, 3) } };
};

// ---- creep ---------------------------------------------------------------------------------------------
const ACI_EX: CreepLaw = { t: 'aci209', RH: 70, h0: 0.2, ts: 7, steam: false, type3: false, slump: 0.075, fine: 40, air: 2, cement: 409 };
const EC2_EX: CreepLaw = { t: 'ec2', RH: 80, h0: 0.5, ts: 0, cls: 'N', fcm: 43e6 };
/**
 * A strut free to shorten under a constant stress σ from age t0 on: the strain is σ J(t, t0) + the shrinkage since t0, whatever the time steps.
 * law 1: example of ACI 209.2R-08, Appendix C (fcm28 = 33.3 MPa, Ecm28 = 28,178 MPa); law 2: benchmark DCE-EN18 of SOFiSTiK (EN 1992-1-1).
 */
const creepStrut: Builder = p => {
  const law = p.law === 2 ? EC2_EX : ACI_EX, m: Material = { ...material('Concrete', p.E, 0.2, 0, 35e6, 0), creep: law }, A = 0.09, els = [beam(v(0, 0, 0), v(0, 0, 1), m, secRect(0.3, 0.3), { id: 'C' })], days = p.t - p.t0;
  const opt = { kind: 'staged' as const, stages: [stage('Loaded', { add: ['C'], loads: put('P'), days, age: p.t0 })], shrinkage: p.sh === 1, stepsPerDecade: 6 };
  const strain = (r: FEResult) => -uAt(r, v(0, 0, 1), 2, endCase(r));
  return { model: mk(els, [support(v(0, 0, 0), 'fixed')], [pointLoad(v(0, 0, 1), v(0, 0, -(p.s || 0) * A), v(), 'P')]), options: opt, quantities: { compliance: r => strain(r) / p.s * 1e12, phi: r => strain(r) * p.E / p.s - 1, shrink: r => strain(r) * 1e6 } };
};
/**
 * Concrete (Kc = Ec Ac) and steel (Ks) strain together under a constant force P, with the rate-of-creep law and shrinkage
 * proportional to it. dε = dNc/Kc + Nc dφ/Kc − (εs/φ∞) dφ = dNs/Ks with dNs = −dNc gives, for a = Ks/(Ks + Kc),
 *   Nc(φ) = Nc,0 e^(−aφ) + Kc (εs/φ∞)(1 − e^(−aφ)),   Nc,0 = −P Kc/(Ks + Kc)  (tension positive).
 * With a rigid restraint in place of the steel and no load this is σ = E (εs/φ∞)(1 − e^−φ) (the factor (1 − e^−φ)/φ of PCA; Freyermuth 1969).
 */
const creepComposite: Builder = p => {
  const m = concrete(p, rate(p, p.sh)), st = material('Steel', 200e9, 0.3, 0, 355e6, 0), sc = secRect(0.4, 0.4), As = p.As, L = 3, held = p.held === 1, top = v(0, 0, L);
  const els: ElementPart[] = [beam(v(), top, m, sc, { id: 'Concrete', type: 'truss' }), ...(held ? [] : [beam(v(), v(0, 0, L / 2), st, secGeneric('Steel', As, 1e-6, 1e-6, 1e-6), { id: 'Steel', type: 'truss' }), beam(v(0, 0, L / 2), top, st, secGeneric('Steel', As, 1e-6, 1e-6, 1e-6), { id: 'Steel', type: 'truss' })])];
  const sups = [support(v(), 'fixed'), support(top, held ? 'fixed' : 'ux uy'), ...(held ? [] : [support(v(0, 0, L / 2), 'ux uy')])], age = 28, days = p.days, phi = dPhi(p, age, age + days), Kc = p.E * 0.16, Ks = 200e9 * As, a = held ? 1 : Ks / (Ks + Kc), N0 = held ? 0 : -p.P * Kc / (Ks + Kc);
  return {
    model: mk(els, sups, [pointLoad(top, v(0, 0, -(p.P || 1)), v(), 'P')]), options: { kind: 'staged', stages: [stage('All', { add: held ? ['Concrete'] : ['Concrete', 'Steel'], loads: held ? [] : put('P'), days, age })], stepsPerDecade: p.k ?? 24 },
    quantities: { start: r => memberForces(r.model, r.cases[0], 0, 0)[0], concrete: r => memberForces(r.model, r.cases[endCase(r)], 0, 0)[0] },
    reference: () => ({ start: N0, concrete: N0 * Math.exp(-a * phi) + Kc * p.sh / p.phi * (1 - Math.exp(-a * phi)) }),
  };
};
/** Relaxation σ(t)/σ(t0) from ∫J(t, t')dσ(t') = const by the midpoint rule on a fine logarithmic grid with Richardson extrapolation (not the scheme of the solver). */
export function volterraRelaxation(law: CreepLaw, mat: Material, t0: number, t: number, n = 1200): number {
  const f = creepFunctions(law, mat, secRect(0.4, 0.4));
  const run = (N: number) => {
    const d = Array.from({ length: N + 1 }, (_, i) => (i === 0 ? 0 : 1e-5 * ((t - t0) / 1e-5) ** (i / N))), s = [1 / f.J(t0, t0)];
    for (let i = 1; i <= N; i++) { let q = f.J(t0 + d[i], t0) * s[0]; for (let j = 1; j < i; j++) q += f.J(t0 + d[i], t0 + (d[j] + d[j - 1]) / 2) * s[j]; s.push((1 - q) / f.J(t0 + d[i], t0 + (d[i] + d[i - 1]) / 2)); }
    return s.reduce((a, b) => a + b, 0) / s[0];
  };
  return (4 * run(2 * n) - run(n)) / 3;
}
/** A member shortened by a support movement at age t0 and then held: its force relaxes. law 1: ACI 209R-92, 2: EN 1992-1-1. */
const creepRelax: Builder = p => {
  const law = p.law === 2 ? { ...EC2_EX, h0: 0.2, RH: 60, fcm: 38e6 } : { ...ACI_EX, h0: 0.2 }, m = concrete(p, law), top = v(0, 0, 4);
  return {
    model: mk([beam(v(), top, m, secRect(0.4, 0.4), { id: 'C' })], [support(v(), 'fixed'), support(top, 'fixed', { disp: [0, 0, -1e-3, 0, 0, 0] })], []), options: { kind: 'staged', stages: [stage('Held', { add: ['C'], days: p.t - p.t0, age: p.t0 })], shrinkage: false, stepsPerDecade: p.k ?? 24 },
    quantities: { ratio: r => memberForces(r.model, r.cases[endCase(r)], 0, 0)[0] / memberForces(r.model, r.cases[0], 0, 0)[0] }, reference: () => ({ ratio: volterraRelaxation(law, m, p.t0, p.t) }),
  };
};
/**
 * Creep buckling: pinned column under a constant axial force P = β PE with a lateral load q0 sin(πx/L), rate-of-creep law.
 * For the sine shape the moment is P a + q0 (L/π)², so a = J∗d(βa + aq) with aq = q0 L⁴/(π⁴EI): a0 = aq/(1 − β) and
 * (1 − β) da = (βa + aq) dφ, which gives  a(φ) = (a0 + aq/β) exp[βφ/(1 − β)] − aq/β.
 * The load is linear between the nodes; it is scaled so that its first sine term is q0.
 */
const creepColumn: Builder = p => {
  const { L, beta } = p, n = p.n ?? 12, m = concrete(p, rate(p)), s = secRect(0.3, 0.3), z = Math.PI / (2 * n), EI = p.E * s.Iy, P = beta * Math.PI ** 2 * EI / L ** 2, q0 = p.q / (Math.sin(z) / z) ** 2, els = beamChain(v(), v(0, 0, L), n, m, s, { id: 'C' }).map((e, i) => ({ ...e, id: `C${i}`, ci: 0, cn: 1 }));
  const q = (i: number) => v(q0 * Math.sin(Math.PI * i / n), 0, 0), age = 28;
  const loads = [pointLoad(v(0, 0, L), v(0, 0, -P), v(), 'P'), ...els.map((_, i) => lineLoad(q(i), q(i + 1), { ids: [`C${i}`], lc: 'P' }))], phi = dPhi(p, age, age + p.days), aq = p.q * L ** 4 / (Math.PI ** 4 * EI), a0 = aq / (1 - beta);
  return {
    model: mk(els, [support(v(), 'ux uy uz rz'), support(v(0, 0, L), 'ux uy')], loads), options: { kind: 'staged', pDelta: true, stages: [stage('Loaded', { add: ['C*'], loads: put('P'), days: p.days, age })], stepsPerDecade: p.k ?? 24 },
    quantities: { start: r => uAt(r, v(0, 0, L / 2), 0, 0), end: r => uAt(r, v(0, 0, L / 2), 0, endCase(r)) }, reference: () => ({ start: a0, end: (a0 + aq / beta) * Math.exp(beta * phi / (1 - beta)) - aq / beta }),
  };
};
Object.assign(BUILDERS, { solidPatch, solidHanging, solidBending, solidCantilever, solidRing, solidTwisted, solidLame, solidModes, solidColumn, solidThermal, stagedJoin, stagedProp, stagedStories, stagedRemove, creepStrut, creepComposite, creepRelax, creepColumn });
