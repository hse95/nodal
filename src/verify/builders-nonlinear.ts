/**
 * Benchmark builders for the nonlinear engine: uniaxial laws, fiber sections and elements, links, nonlinear static and
 * nonlinear time history analysis. Every reference value is a closed form or an exact piecewise solution derived here
 * from the equations, not a result of the engine.
 */
import { v, V3 } from '../geom/vec';
import { material, secRect, secI, FiberSection, UniaxialMaterial, LinkLaw, ElementPart, LoadPart, G_STANDARD } from '../fe/model';
import { beam, beamChain, support, pointLoad, pointMass, link } from '../fe/parts';
import { nearestNode } from '../fe/post';
import { JOINT_DEPTH, barSlip, outlineFibers, rectFibers } from '../fe/fiber';
import { runAnalysis } from '../fe/analysis';
import type { FEResult } from '../fe/system';
import type { NLOptions } from '../fe/nonlinear';
import { BUILDERS, mk } from './builders';
import type { Builder, Built, Params } from './builders';

const g = G_STANDARD;
const fibered = (els: ElementPart[], fiber: FiberSection): ElementPart[] => els.map(e => (e.kind === 'beam' ? { ...e, fiber } : e));
/** Index of the step at which each target of a displacement protocol is reached. */
const reached = (r: FEResult, targets: number[]): number[] => { const d = r.nl!.disp!, out: number[] = []; let i = 0; for (const t of targets) { while (i < d.length - 1 && Math.abs(d[i] - t) > 1e-9 * Math.max(...targets.map(Math.abs))) i++; out.push(i); } return out; };
const interp = (t: number[], y: number[], x: number): number => { let i = 1; while (i < t.length - 1 && t[i] < x - 1e-12) i++; const s = (x - t[i - 1]) / (t[i] - t[i - 1] || 1); return y[i - 1] + s * (y[i] - y[i - 1]); };
/** ∮ f dd over the points from ia to ib (trapezoidal rule). */
const loop = (d: number[], f: number[], ia: number, ib: number): number => { let s = 0; for (let i = ia + 1; i <= ib; i++) s += (f[i] + f[i - 1]) / 2 * (d[i] - d[i - 1]); return s; };
const bisect = (f: (x: number) => number, a: number, b: number): number => { let fa = f(a); for (let i = 0; i < 200; i++) { const m = (a + b) / 2, fm = f(m); if (fa * fm <= 0) b = m; else { a = m; fa = fm; } } return (a + b) / 2; };

// ---- B57, B58: a bar under axial strain -----------------------------------------------------------
/** Bar with one fiber material pulled through strains: law 1 bilinear, 2 Giuffré–Menegotto–Pinto, 3 concrete, 4 reinforcing steel, 5 slip of a bar over the depth of a joint. */
const nlBar: Builder = (p): Built => {
  const L = 1, A = 0.01, law = Math.round(p.law), E = p.E ?? 200e9, fy = p.fy ?? 400e6, b = p.b ?? 0.02, ey = fy / E, fc = p.fc ?? 30e6, ec0 = p.ec0 ?? 0.002, fcu = p.fcu ?? 6e6, ecu = p.ecu ?? 0.006;
  const m: UniaxialMaterial = law === 1 ? { t: 'bilinear', E, fy, b } : law === 2 ? { t: 'menegotto', E, fy, b, R0: 20, cR1: 0.925, cR2: 0.15 } : law === 4 ? { t: 'rebar', E, fy, fu: p.fu, esh: p.esh, Esh: p.Esh, esu: p.esu } : law === 5 ? barSlip('bond', { t: 'bilinear', E, fy, b }, p.db, fc) : { t: 'concrete', fc, ec0, fcu, ecu };
  const sy = ey * fy * (p.db ?? 0) / (8 * Math.sqrt(fc * 1e6)) / JOINT_DEPTH, e5 = ey + (0.1 - ey) / 9, x5 = sy + (e5 + ey) * b * E * (e5 - ey) * (p.db ?? 0) / (4 * Math.sqrt(fc * 1e6)) / JOINT_DEPTH;
  const strains = law === 5 ? [sy / 4, sy, x5, x5 - 0.3 * sy, -sy / 2, 0.9 * x5] : law === 4 ? [0.8 * ey, 0.005, 0.03, 0.1, 0.098] : law === 3 ? [-0.5 * ec0, -1.5 * ec0, -ec0, -0.1 * ec0, -2.5 * ec0, -1.2 * ec0, -4 * ec0] : [4 * ey, 3 * ey, -4 * ey, -ey, 5 * ey];
  const els = fibered([beam(v(), v(L, 0, 0), material('Bar', E, 0.3, 0, fy, 0), secRect(0.1, 0.1), { id: 'bar' })], { name: 'bar', fibers: rectFibers(-0.05, 0.05, -0.05, 0.05, 1, 1, 0), mats: [m], nip: 3 });
  const model = mk(els, [support(v(), 'fixed'), support(v(L, 0, 0), 'uy uz rx ry rz')], [pointLoad(v(L, 0, 0), v(1000, 0, 0), v(), 'P')]);
  const nl: NLOptions = { geometry: 'linear', pattern: 'P', direction: 'x', node: nearestNode(model, v(L, 0, 0)), protocol: strains, step: law === 5 ? sy / 4 : law === 4 ? ey : (law === 3 ? ec0 : ey) / 4 };
  const q: Built['quantities'] = {}; strains.forEach((_, i) => { q[`s${i + 1}`] = r => r.nl!.shear![reached(r, strains)[i]] / A; });
  return {
    model, options: { kind: 'nl-static', nl }, quantities: q,
    reference: () => {
      const s: number[] = [];
      if (law === 1) {
        // Hand calculation with the two parallel yield lines b E ε ± (1 − b) fy; an elastic branch has the range 2 fy.
        const up = (e: number) => b * E * e + (1 - b) * fy, lo = (e: number) => b * E * e - (1 - b) * fy;
        s.push(up(strains[0]), up(strains[0]) - E * (strains[0] - strains[1]), lo(strains[2]), Math.min(lo(strains[2]) + E * (strains[3] - strains[2]), up(strains[3])), up(strains[4]));
      } else if (law === 2) {
        // The published equations evaluated branch by branch: tension, unloading to −4 εy, reloading to 5 εy.
        const curve = (e: number, er: number, sr: number, e0: number, s0: number, R: number) => { const x = (e - er) / (e0 - er); return sr + (s0 - sr) * (b * x + (1 - b) * x / (1 + Math.abs(x) ** R) ** (1 / R)); };
        const branch = (er: number, sr: number, dir: number, em: number) => { const e0 = (dir * fy * (1 - b) - sr + E * er) / (E * (1 - b)), s0 = dir * fy + b * E * (e0 - dir * ey), xi = Math.abs((em - e0) / ey); return (e: number) => curve(e, er, sr, e0, s0, 20 * (1 - 0.925 * xi / (0.15 + xi))); };
        const s1 = curve(strains[0], 0, 0, ey, fy, 20), down = branch(strains[0], s1, -1, -ey), s3 = down(strains[2]), up = branch(strains[2], s3, 1, strains[0]);
        s.push(s1, down(strains[1]), s3, up(strains[3]), up(strains[4]));
      } else if (law === 4) {
        // Natural strain and stress on the monotonic curve, and the unloading modulus after a plastic strain.
        const { fu, esh, Esh, esu } = p, F = fu * (1 + esu), a = Math.log(1 + esh), z = Math.log(1 + esu), C = fy * (1 + esh) - F * (1 - z + a), P = (F - (1 + esh) * fy - (1 + esh) ** 2 * Esh) * (z - a) / C;
        const hard = (e: number) => { const n = Math.log(1 + e); return (C * ((z - n) / (z - a)) ** P + F * (1 - z + n)) / (1 + e); }, s4 = hard(0.1), f4 = 1.1 * s4, Eu = E * (0.82 + 1 / (5.55 + 1000 * (Math.log(1.1) - f4 / E)));
        s.push(E * Math.log(1 + strains[0]) / (1 + strains[0]), fy, hard(0.03), s4, (f4 + Eu * Math.log(1.098 / 1.1)) / 1.098);
      } else if (law === 5) {
        // √fc of bond stress: half of the yield stress at a quarter of the slip at yield. Unloading 2 fy/sy, then straight lines: to yield on the side not loaded yet, and back to the largest slip.
        const top = fy + b * E * (e5 - ey), zero = x5 - top / (2 * fy) * sy, low = -fy * (zero + sy / 2) / (zero + sy), back = -sy / 2 - low / (2 * fy) * sy;
        s.push(fy / 2, fy, top, top - 0.6 * fy, low, top * (0.9 * x5 - back) / (x5 - back));
      } else {
        const env = (e: number) => (e <= ec0 ? fc * (2 * e / ec0 - (e / ec0) ** 2) : e < ecu ? fc + (fcu - fc) * (e - ec0) / (ecu - ec0) : fcu);
        const plastic = (e: number) => { const n = e / ec0; return ec0 * (n < 2 ? 0.145 * n * n + 0.13 * n : 0.707 * (n - 2) + 0.834); };
        const line = (e: number, em: number) => { const ep = plastic(em); return e <= ep ? 0 : env(em) * (e - ep) / (em - ep); };
        s.push(-env(0.5 * ec0), -env(1.5 * ec0), -line(ec0, 1.5 * ec0), -line(0.1 * ec0, 1.5 * ec0), -env(2.5 * ec0), -line(1.2 * ec0, 2.5 * ec0), -env(4 * ec0));
      }
      return Object.fromEntries(s.map((x, i) => [`s${i + 1}`, x]));
    },
  };
};

// ---- B59: pure bending of steel sections -------------------------------------------------------------
/** Cantilever under an end moment: constant curvature κ = 2 w/L². shape 1 rectangle, 2 I strong axis, 3 I weak axis. */
const nlPureBending: Builder = (p): Built => {
  const L = 1, E = 200e9, fy = 250e6, shape = Math.round(p.shape), h = p.h ?? 0.2, bb = p.b ?? 0.1, tw = 0.008, tf = 0.012, weak = shape === 3;
  const sec = shape === 1 ? secRect(bb, h) : secI(h, bb, tw, tf), c = weak ? bb / 2 : h / 2, ky = fy / E / c;
  const fibers = shape === 1 ? rectFibers(-bb / 2, bb / 2, -h / 2, h / 2, 1, Math.round(p.n ?? 40), 0) : outlineFibers(sec, Math.round(p.n ?? 10));
  const els = fibered([beam(v(), v(L, 0, 0), material('Steel', E, 0.3, 0, fy, 0), sec, { id: 'beam' })], { name: sec.name, fibers, mats: [{ t: 'bilinear', E, fy, b: 0 }], nip: 3 });
  const model = mk(els, [support(v(), 'fixed'), support(v(L, 0, 0), weak ? 'uz rx ry' : 'uy rx rz')], [pointLoad(v(L, 0, 0), v(), weak ? v(0, 0, 1000) : v(0, -1000, 0), 'M')]);
  const ks = [0.5, 1.5, 2, 5, 100].map(x => x * ky), w = ks.map(k => k * L * L / 2), at = (i: number) => (r: FEResult) => 1000 * r.nl!.t[reached(r, w)[i]];
  return {
    model, options: { kind: 'nl-static', nl: { geometry: 'linear', pattern: 'M', direction: weak ? 'y' : 'z', node: nearestNode(model, v(L, 0, 0)), protocol: w, step: w[1] } },
    quantities: { elastic: at(0), M15: at(1), M2: at(2), M5: at(3), Mp: at(4) },
    reference: () => {
      // Plane sections and σ = fy min(1, s/c') at the distance s from the neutral axis, with c' = c κy/κ. Over a strip of
      // width t from s0 to s1:  ∫ σ s ds = fy [(m³ − s0³)/(3 c') + (s1² − m²)/2],  m = min(max(c', s0), s1); both halves count.
      const strips = shape === 1 ? [[0, h / 2, bb]] : weak ? [[0, tw / 2, h], [tw / 2, bb / 2, 2 * tf]] : [[0, h / 2 - tf, tw], [h / 2 - tf, h / 2, bb]], I = weak ? sec.Iz : sec.Iy;
      const M = (k: number) => { const q = c * ky / k; return 2 * fy * strips.reduce((a, [s0, s1, t]) => { const m = Math.min(Math.max(q, s0), s1); return a + t * ((m ** 3 - s0 ** 3) / (3 * q) + (s1 * s1 - m * m) / 2); }, 0); };
      return { elastic: E * I * ks[0], M15: M(ks[1]), M2: M(ks[2]), M5: M(ks[3]), Mp: M(ks[4]) };
    },
  };
};

// ---- B111: strain penetration ----------------------------------------------------------------------------
/** Elastic cantilever with fibers and tip load P; the end section keeps its deformation over the length Ls inside the footing (end 0) or beyond the free tip (end 1). */
const nlSlip: Builder = (p): Built => {
  const L = 2, b = 0.05, h = 0.1, E = 200e9, P = 1000, Ls = p.Ls ?? 0.2, n = 20, fibers = rectFibers(-b / 2, b / 2, -h / 2, h / 2, 1, n, 0), EI = E * fibers.reduce((s, f) => s + f[1] * f[1] * f[2], 0), w = P * L ** 3 / (3 * EI);
  const els = fibered([beam(v(), v(L, 0, 0), material('Steel', E, 0.3, 0, 0, 0), secRect(b, h), { id: 'beam' })], { name: 'elastic', fibers, mats: [{ t: 'elastic', E }], nip: Math.round(p.nip ?? 4), slip: Math.round(p.end ?? 0) === 0 ? [Ls, 0] : [0, Ls] });
  const model = mk(els, [support(v(), 'fixed')], [pointLoad(v(L, 0, 0), v(0, 0, -P), v(), 'P')]);
  return {
    model, options: { kind: 'nl-static', nl: { geometry: 'linear', pattern: 'P', direction: '-z', node: nearestNode(model, v(L, 0, 0)), control: 'load', protocol: [1], step: 0.5 } },
    quantities: { tip: r => r.nl!.disp![r.nl!.disp!.length - 1] }, reference: () => ({ tip: w + (Math.round(p.end ?? 0) === 0 ? P * L * L * Ls / EI : 0) }),
  };
};

// ---- B60, B61, B71: plastic members --------------------------------------------------------------------
/** Rectangular cantilever, elastic–perfectly plastic, tip load P = p Py: spread of plasticity from the fixed end. */
const nlCantilever: Builder = (p): Built => {
  const L = 2, b = 0.05, h = 0.1, E = 200e9, fy = 250e6, Py = fy * b * h * h / 6 / L, dy = Py * L ** 3 / (3 * E * b * h ** 3 / 12), force = Math.round(p.control ?? 1) === 1;
  const els = fibered(beamChain(v(), v(L, 0, 0), Math.round(p.n ?? 4), material('Steel', E, 0.3, 0, fy, 0), secRect(b, h), { id: 'beam' }), { name: 'rectangle', fibers: rectFibers(-b / 2, b / 2, -h / 2, h / 2, 1, Math.round(p.nf ?? 40), 0), mats: [{ t: 'bilinear', E, fy, b: 0 }], nip: 5 });
  const model = mk(els, [support(v(), 'fixed')], [pointLoad(v(L, 0, 0), v(0, 0, -Py), v(), 'P')]);
  return {
    model, options: { kind: 'nl-static', nl: { geometry: 'linear', pattern: 'P', direction: '-z', node: nearestNode(model, v(L, 0, 0)), ...(force ? { control: 'load', protocol: [p.p], step: 0.05 } : { protocol: [12 * dy], step: 0.2 * dy }) } },
    quantities: { ratio: r => r.nl!.disp![r.nl!.disp!.length - 1] / dy, collapse: r => Math.max(...r.nl!.t), energy: r => r.nl!.energyError },
  };
};
/** Collapse loads: frame 1 propped cantilever with a central load, 2 fixed portal under sway load, 3 fixed portal with sway and vertical load (combined mechanism). */
const nlCollapse: Builder = (p): Built => {
  const kind = Math.round(p.frame), L = 4, b = 0.04, h = 0.04, E = 200e9, fy = 250e6, Mp = fy * b * h * h / 4, mat = material('Steel', E, 0.3, 0, fy, 0), sec = secRect(b, h);
  const f: FiberSection = { name: 'square', fibers: rectFibers(-b / 2, b / 2, -h / 2, h / 2, 1, 20, 0), mats: [{ t: 'bilinear', E, fy, b: 0 }], nip: 5 }, ch = (a: V3, c: V3, n: number, id: string) => fibered(beamChain(a, c, n, mat, sec, { id }), f);
  const els = kind === 1 ? ch(v(), v(L, 0, 0), 4, 'beam') : [...ch(v(), v(0, 0, L), 2, 'left'), ...ch(v(0, 0, L), v(L, 0, L), 4, 'beam'), ...ch(v(L, 0, 0), v(L, 0, L), 2, 'right')];
  const loads: LoadPart[] = kind === 1 ? [pointLoad(v(L / 2, 0, 0), v(0, 0, -1000), v(), 'P')] : [pointLoad(v(0, 0, L), v(1000, 0, 0), v(), 'P'), ...(kind === 3 ? [pointLoad(v(L / 2, 0, L), v(0, 0, -2000), v(), 'P')] : [])];
  const all: V3[] = els.flatMap(e => (e.kind === 'beam' ? [e.a, e.b] : [])), bases = kind === 1 ? [v()] : [v(), v(L, 0, 0)], seen = new Set<string>(), sups = bases.map(q => support(q, 'fixed'));
  for (const q of all) { const k = `${q.x},${q.z}`; if (seen.has(k) || bases.some(o => o.x === q.x && o.z === q.z)) continue; seen.add(k); sups.push(support(q, kind === 1 && q.x === L ? 'uy uz rx rz' : 'uy rx rz')); }
  const model = mk(els, sups, loads), c = kind === 1 ? v(L / 2, 0, 0) : v(0, 0, L);
  return {
    model, options: { kind: 'nl-static', nl: { geometry: 'linear', pattern: 'P', direction: kind === 1 ? '-z' : 'x', node: nearestNode(model, c), protocol: [3], step: 0.05 } },
    // Collapse load times L/Mp: 6 (propped cantilever), 4 (sway), 3 for H with V = 2H (H L + V L/2 = 6 Mp).
    quantities: { factor: r => 1000 * Math.max(...r.nl!.t) * L / Mp },
  };
};
/** Column with a constant axial load pushed far beyond yield: with P-Δ the base moment is H L + P δ = Mpc. */
const nlPDelta: Builder = (p): Built => {
  const L = 2, b = 0.1, h = 0.1, E = 200e9, fy = 250e6, Ny = fy * b * h, P = p.ratio * Ny, Mpc = fy * b * h * h / 4 * (1 - p.ratio ** 2);
  const els = fibered(beamChain(v(), v(0, 0, L), 4, material('Steel', E, 0.3, 0, fy, 0), secRect(b, h), { id: 'column' }), { name: 'square', fibers: rectFibers(-b / 2, b / 2, -h / 2, h / 2, 1, 40, 0), mats: [{ t: 'bilinear', E, fy, b: 0 }], nip: 5 });
  const model = mk(els, [support(v(), 'fixed'), ...[1, 2, 3, 4].map(i => support(v(0, 0, L * i / 4), 'uy rx rz'))], [pointLoad(v(0, 0, L), v(0, 0, -P), v(), 'N'), pointLoad(v(0, 0, L), v(1000, 0, 0), v(), 'H')]), D = 0.3;
  const last = (x: number[]) => x[x.length - 1];
  return {
    model, options: { kind: 'nl-static', nl: { geometry: 'pdelta', gravity: 'N', pattern: 'H', direction: 'x', node: nearestNode(model, v(0, 0, L)), protocol: [D], step: 0.005 } },
    quantities: { baseMoment: r => last(r.nl!.shear!) * L + P * last(r.nl!.disp!), slope: r => { const n = r.nl!, i = n.disp!.findIndex(x => x > 0.25), k = n.disp!.length - 1; return (n.shear![k] - n.shear![i]) / (n.disp![k] - n.disp![i]); } },
    reference: () => ({ baseMoment: Mpc, slope: -P / L }),
  };
};

// ---- B62: reinforced concrete section -----------------------------------------------------------------
/** Singly reinforced section in pure bending by strain compatibility: parabolic stress block, yielding steel. */
const nlRCSection: Builder = (p): Built => {
  const L = 1, b = 0.3, h = 0.5, d = 0.44, As = p.As ?? 1.5e-3, fc = 30e6, ec0 = 0.002, fy = 420e6, E = 200e9, k = p.kappa;
  const nz = Math.round(p.n ?? 100), fibers = [...rectFibers(-b / 2, b / 2, -h / 2, h / 2, 1, nz, 0), [0, h / 2 - d, -As, 0], [0, h / 2 - d, As, 1]];
  const mats: UniaxialMaterial[] = [{ t: 'concrete', fc, ec0, fcu: 0.2 * fc, ecu: 0.006 }, { t: 'bilinear', E, fy, b: 0 }];
  const els = fibered([beam(v(), v(L, 0, 0), material('RC', 2 * fc / ec0, 0.2, 0, fc, 0), secRect(b, h), { id: 'beam' })], { name: 'RC', fibers, mats, nip: 3 });
  const model = mk(els, [support(v(), 'fixed'), support(v(L, 0, 0), 'uy rx rz')], [pointLoad(v(L, 0, 0), v(), v(0, -1000, 0), 'M')]), w = k * L * L / 2;
  const last = (x: number[]) => x[x.length - 1];
  return {
    // Compression at +z: the free end bends upwards. One increment, so that no concrete fiber unloads when the neutral axis moves up on yielding.
    model, options: { kind: 'nl-static', nl: { geometry: 'linear', pattern: 'M', direction: 'z', node: nearestNode(model, v(L, 0, 0)), protocol: [w], step: w } },
    quantities: { moment: r => 1000 * last(r.nl!.t), top: r => { const s = r.nl!.sections[0]; return -(last(s.e0) + last(s.ky) * h / 2) * 1000; } },
    reference: () => {
      // C(c) = fc b c (η − η²/3) with η = κ c/εc0 ≤ 1 acts at c (2/3 − η/4)/(1 − η/3) from the neutral axis; T = As min(fy, E κ (d − c)).
      const C = (c: number) => { const n = k * c / ec0; return fc * b * c * (n - n * n / 3); }, T = (c: number) => As * Math.min(fy, E * k * (d - c)), c = bisect(x => C(x) - T(x), 1e-4, d), n = k * c / ec0;
      return { moment: C(c) * c * (2 / 3 - n / 4) / (1 - n / 3) + T(c) * (d - c), top: 1000 * k * c };
    },
  };
};

// ---- one mass on a link ---------------------------------------------------------------------------------
/** A mass at (0.5, 0, 0) that moves along X, tied to the origin by a link with the given law in its axial direction. */
function sdof(law: LinkLaw, m: number, extra: LinkLaw | null = null) {
  const a = v(), b = v(0.5, 0, 0), els: ElementPart[] = [link(a, b, [law], { id: 'Link' }), ...(extra ? [link(a, b, [extra], { id: 'Spring' })] : []), ...(m > 0 ? [pointMass(b, m)] : [])];
  const model = mk(els, [support(a, 'fixed'), support(b, 'uy uz rx ry rz')], [pointLoad(b, v(1000, 0, 0), v(), 'P')]);
  return { model, node: nearestNode(model, b) };
}
const dynamic = (node: number, o: NLOptions): Built['options'] => ({ kind: 'nl-history', nl: { geometry: 'linear', damping: 0, monitors: [node], dof: 0, frames: 20, ...o } });

/** B63: elastic–perfectly plastic oscillator under a half-sine force pulse; exact solution branch by branch. */
const nlPulse: Builder = (p): Built => {
  const m = 1000, T = 1, w = 2 * Math.PI / T, k = m * w * w, fy = p.fy, P0 = 1000 * p.p0, td = p.td * T, dt = T / (p.steps ?? 400), tEnd = 3 * T, { model, node } = sdof({ t: 'bilinear', k, fy, r: 0 }, m);
  const n = Math.round(tEnd / dt), record = Array.from({ length: n + 1 }, (_, i) => { const t = i * dt; return [t, t < td ? p.p0 * Math.sin(Math.PI * t / td) : 0]; }), W = Math.PI / td;
  return {
    model, options: dynamic(node, { input: 'P', record, dt }),
    quantities: { peak: r => Math.max(...r.nl!.nodes[0].u[0]), residual: r => { const u = r.nl!.nodes[0].u[0].slice(-Math.round(T / dt)); return (Math.max(...u) + Math.min(...u)) / 2; }, at1: r => interp(r.nl!.t, r.nl!.nodes[0].u[0], 0.9 * T), dissipated: r => r.nl!.energy.links[r.nl!.energy.links.length - 1] },
    reference: () => {
      // State (t, x, v, plastic offset xp). Elastic: m x'' + k (x − xp) = P; yielding: m x'' = P − s fy. Both have closed forms.
      type S = { t: number; x: number; v: number }; let xp = 0, s: S = { t: 0, x: 0, v: 0 }, diss = 0, peak = 0, at1 = 0; const pulse = (t: number) => t < td - 1e-12;
      const el = (o: S, on: boolean) => (t: number): S => { // particular solution A sin Wt with A = P0/(k − m W²)
        const A = on ? P0 / (k - m * W * W) : 0, c1 = o.x - xp - A * Math.sin(W * o.t), c2 = (o.v - A * W * Math.cos(W * o.t)) / w, q = w * (t - o.t); return { t, x: xp + c1 * Math.cos(q) + c2 * Math.sin(q) + A * Math.sin(W * t), v: w * (c2 * Math.cos(q) - c1 * Math.sin(q)) + A * W * Math.cos(W * t) };
      };
      const pl = (o: S, on: boolean, sg: number) => (t: number): S => { const h = t - o.t, A = on ? P0 / m : 0; return { t, v: o.v - sg * fy / m * h - A / W * (Math.cos(W * t) - Math.cos(W * o.t)), x: o.x + o.v * h - sg * fy / m * h * h / 2 - A / (W * W) * (Math.sin(W * t) - Math.sin(W * o.t)) + A / W * Math.cos(W * o.t) * h }; };
      let mode = 0, sg = 1, guard = 0;
      while (s.t < tEnd - 1e-12 && guard++ < 50) {
        const on = pulse(s.t), end = on ? td : tEnd, f = mode ? pl(s, on, sg) : el(s, on), ev = (q: S) => (mode ? q.v * sg : fy - Math.abs(k * (q.x - xp)));
        // Scan finely for the first event, then bisect.
        let t1 = end, hit = false; const N = 20000; for (let i = 1; i <= N; i++) { const t = s.t + (end - s.t) * i / N; if (ev(f(t)) < -1e-9 * (mode ? 1 : fy)) { t1 = bisect(x => ev(f(x)), s.t + (end - s.t) * (i - 1) / N, t); hit = true; break; } }
        for (let i = 0; i <= 4000; i++) peak = Math.max(peak, f(s.t + (t1 - s.t) * i / 4000).x); if (0.9 * T >= s.t && 0.9 * T <= t1) at1 = f(0.9 * T).x;
        const e = f(t1); if (mode) { diss += fy * Math.abs(e.x - s.x); xp += e.x - s.x; }
        if (hit) { if (mode) mode = 0; else { mode = 1; sg = Math.sign(e.x - xp); } } s = e;
      }
      return { peak, residual: xp, at1, dissipated: diss };
    },
  };
};
/** B64: oscillator with a linear spring and a linear viscous damper, released from its static deflection. */
const nlDashpot: Builder = (p): Built => {
  const m = 1000, T = 1, w = 2 * Math.PI / T, k = m * w * w, z = p.zeta, c = 2 * z * m * w, wd = w * Math.sqrt(1 - z * z), { model, node } = sdof({ t: 'linear', k, c }, m), x0 = 1000 / k;
  const run = (steps: number) => dynamic(node, { input: 'P', record: [[0, 1], [0, 0], [4 * T, 0]], dt: T / steps }), exact = (t: number) => x0 * Math.exp(-z * w * t) * (Math.cos(wd * t) + z * w / wd * Math.sin(wd * t));
  const err = (r: FEResult) => { const h = r.nl!, i = h.t.findIndex(t => Math.abs(t - 1.25 * T) < 1e-9); return h.nodes[0].u[0][i] - exact(1.25 * T); };
  return {
    model, options: run(p.steps ?? 400),
    quantities: { at: r => interp(r.nl!.t, r.nl!.nodes[0].u[0], T) / x0, at3: r => interp(r.nl!.t, r.nl!.nodes[0].u[0], 3 * T) / x0, energy: r => r.nl!.energy.links[r.nl!.energy.links.length - 1] / (0.5 * k * x0 * x0), order: () => Math.log2(err(runAnalysis(model, run(100))) / err(runAnalysis(model, run(200)))) },
    reference: () => { const t = 4 * T, x = exact(t), v1 = -x0 * Math.exp(-z * w * t) * (z * z * w * w / wd + wd) * Math.sin(wd * t); return { at: exact(T) / x0, at3: exact(3 * T) / x0, energy: 1 - (0.5 * k * x * x + 0.5 * m * v1 * v1) / (0.5 * k * x0 * x0) }; },
  };
};
/** Γ(x) by the Lanczos approximation (g = 7, 9 terms), accurate to about 1e-15. */
const gamma = (x: number): number => { const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7]; x -= 1; let a = c[0]; const t = x + 7.5; for (let i = 1; i < 9; i++) a += c[i] / (x + i); return Math.sqrt(2 * Math.PI) * t ** (x + 0.5) * Math.exp(-t) * a; };
/** B65: damper under a harmonic displacement, driven through a spring 10⁶ times stiffer than the damper. */
const nlDamper: Builder = (p): Built => {
  const c = 100e3, al = p.alpha, u0 = 0.05, T = 2, w = 2 * Math.PI / T, k = p.k ?? 0, F = c * (w * u0) ** al, K = 1e6 * F / u0, m = K / (1000 * w) ** 2, n = 400, cycles = 6;
  const { model, node } = sdof({ t: 'damper', k, c, alpha: al }, m, { t: 'linear', k: K, c: 0 });
  // u = u0 (1 − cos ωt): amplitude u0 about u0, from rest.
  const record = Array.from({ length: cycles * n + 1 }, (_, i) => [i * T / n, K * u0 / 1000 * (1 - Math.cos(2 * Math.PI * i / n))]);
  return {
    model, options: dynamic(node, { input: 'P', record }),
    quantities: { energy: r => { const l = r.nl!.links[0]; return loop(l.d[0], l.f[0], (cycles - 1) * n, cycles * n); }, force: r => Math.max(...r.nl!.links[0].f[0].slice(-n)) },
    reference: () => (k > 0 ? { energy: Math.PI * c * w * u0 * u0 / (1 + (c * w / k) ** 2), force: c * w * u0 / Math.sqrt(1 + (c * w / k) ** 2) }
      : { energy: 2 ** (2 + al) * gamma(1 + al / 2) ** 2 / gamma(2 + al) * c * w ** al * u0 ** (1 + al), force: F }),
  };
};
/** B66, B68: one link pushed through a displacement protocol. law 1 Bouc–Wen, 2 bilinear. */
const nlLoop: Builder = (p): Built => {
  const k = 1e7, fy = 5e4, r0 = p.r, dy = fy / k, D = p.D * dy, bw = Math.round(p.law) === 1, n = p.exp ?? 1, { model, node } = sdof(bw ? { t: 'boucwen', k, fy, r: r0, exp: n } : { t: 'bilinear', k, fy, r: r0 }, 0);
  const path = [D, -D, D], at = (r: FEResult) => reached(r, path), f = (r: FEResult, i: number) => r.nl!.shear![at(r)[i]];
  return {
    model, options: { kind: 'nl-static', nl: { geometry: 'linear', pattern: 'P', node, protocol: path, step: D / 100 } },
    quantities: { f1: r => f(r, 0), f2: r => f(r, 1), f3: r => f(r, 2), keff: r => (f(r, 2) - f(r, 1)) / (2 * D), energy: r => { const [a, , c] = at(r); return loop(r.nl!.disp!, r.nl!.shear!, a, c); }, half: r => { const [a, b] = at(r); let i = a; while (i < b && r.nl!.disp![i] > 1e-9 * D) i++; return r.nl!.shear![i]; } },
    reference: () => {
      const Q = (1 - r0) * fy;
      if (!bw) return { f1: r0 * k * D + Q, f2: -r0 * k * D - Q, f3: r0 * k * D + Q, keff: r0 * k + Q / D, energy: 4 * Q * (D - dy), half: r0 * k * 0 - Q };
      // n = 1: z = 1 − (1 − z0) e^(−x) while loading; the way back is straight (slope 1) until z = 0. n = 2: tanh instead.
      const grow = (x: number) => (n === 1 ? 1 - Math.exp(-x) : Math.tanh(x)), z1 = grow(p.D), z2 = -grow(2 * p.D - z1), z3 = grow(2 * p.D + z2), zh = p.D > z1 ? -grow(p.D - z1) : z1 - p.D;
      return { f1: r0 * k * D + Q * z1, f2: -r0 * k * D + Q * z2, f3: r0 * k * D + Q * z3, half: Q * zh, keff: r0 * k + Q * (z3 - z2) / (2 * D), energy: 0 };
    },
  };
};
/** B67: friction pendulum. Test 1: static loop under constant weight; test 2: free vibration from an offset. */
const nlPendulum: Builder = (p): Built => {
  const W = 1e6, m = W / g, R = p.R, mu = p.mu, k = p.k ?? 1e8, a = v(), b = v(0, 0, 0.2), D = p.D, fr: LinkLaw = { t: 'friction', k, mu, R }, T = 2 * Math.PI * Math.sqrt(R / g);
  const model = mk([link(a, b, [{ t: 'linear', k: 1e10, c: 0 }, fr, fr], { id: 'FP' }), pointMass(b, m)], [support(a, 'fixed'), support(b, 'uy rx ry rz')], [pointLoad(b, v(0, 0, -W), v(), 'W'), pointLoad(b, v(W, 0, 0), v(), 'H')]), node = nearestNode(model, b), path = [D, -D, D];
  if (Math.round(p.test) === 1) return {
    model, options: { kind: 'nl-static', nl: { geometry: 'linear', gravity: 'W', pattern: 'H', node, protocol: path, step: D / 400 } },
    quantities: { peak: r => r.nl!.shear![reached(r, path)[0]], energy: r => { const q = reached(r, path); return loop(r.nl!.disp!, r.nl!.shear!, q[0], q[2]); } },
    // The bearing sticks over 2 µW/k at each reversal, so the slip per cycle is 4 (D − µW/k).
    reference: () => ({ peak: W * D / R + mu * W, energy: 4 * mu * W * (D - mu * W / k) }),
  };
  // Released from D: sliding friction shortens every half cycle by 2 µ R; the period stays 2π√(R/g).
  const f0 = D / R + mu, n = 800;
  return {
    model, options: dynamic(node, { gravity: 'W', input: 'H', record: [[0, f0], [0, 0], [2 * T, 0]], dt: T / n }),
    quantities: { half: r => interp(r.nl!.t, r.nl!.nodes[0].u[0], T / 2), full: r => interp(r.nl!.t, r.nl!.nodes[0].u[0], T), two: r => interp(r.nl!.t, r.nl!.nodes[0].u[0], 2 * T), zero: r => { const u = r.nl!.nodes[0].u[0], t = r.nl!.t, i = u.findIndex(x => x <= mu * R); return t[i - 1] + (u[i - 1] - mu * R) / (u[i - 1] - u[i]) * (t[i] - t[i - 1]); } },
    reference: () => ({ half: -(D - 2 * mu * R), full: D - 4 * mu * R, two: D - 8 * mu * R, zero: T / 4 }),
  };
};
/** B69: oscillator that hits a stop: gap of width s with a stiff spring. Exact solution in the two linear branches. */
const nlImpact: Builder = (p): Built => {
  const m = 1000, T = 1, w1 = 2 * Math.PI / T, k1 = m * w1 * w1, k2 = p.ratio * k1, D = 0.1, s = p.gap * D, { model, node } = sdof({ t: 'gap', k: k2, open: s }, m, { t: 'linear', k: k1, c: 0 });
  const w2 = Math.sqrt((k1 + k2) / m), tc = Math.acos(-s / D) / w1, vc = -D * w1 * Math.sin(w1 * tc), xe = -k2 * s / (k1 + k2), A = Math.hypot(-s - xe, vc / w2), ph = Math.atan2(-vc / w2, -s - xe), hold = 2 * (Math.PI - ph) / w2, period = 2 * tc + hold;
  const exact = (t: number): number => { t %= period; if (t < tc) return D * Math.cos(w1 * t); if (t < tc + hold) return xe + A * Math.cos(w2 * (t - tc) + ph); return D * Math.cos(w1 * (period - t)); };
  return {
    model, options: dynamic(node, { input: 'P', record: [[0, k1 * D / 1000], [0, 0], [2.2 * period, 0]], dt: T / (p.steps ?? 2000), duration: 2.2 * period }),
    quantities: { closest: r => Math.min(...r.nl!.nodes[0].u[0]), force: r => -Math.min(...r.nl!.links[0].f[0]), back: r => interp(r.nl!.t, r.nl!.nodes[0].u[0], period), second: r => interp(r.nl!.t, r.nl!.nodes[0].u[0], 1.9 * period), energy: r => r.nl!.energyError },
    reference: () => ({ closest: xe - A, force: k2 * (A - xe - s), back: D, second: exact(1.9 * period) }),
  };
};
/** B70: biaxial Bouc–Wen isolator (n = 2) along an L-shaped path, driven quasi-statically through stiff springs by two ground motions. */
const nlBiaxial: Builder = (p): Built => {
  const k = 1e6, fy = 1e4, r0 = 0.1, dy = fy / k, K = 1e5 * k, m = 1000, a = v(), b = v(0, 0, 0.2), bw: LinkLaw = { t: 'boucwen', k, fy, r: r0, exp: 2 };
  const model = mk([link(a, b, [null, bw, bw], { id: 'Isolator' }), link(v(0.5, 0, 0.2), b, [{ t: 'linear', k: K, c: 0 }, { t: 'linear', k: K, c: 0 }], { id: 'Drive' }), pointMass(b, m)], [support(a, 'fixed'), support(v(0.5, 0, 0.2), 'fixed'), support(b, 'uz rx ry rz')], []), node = nearestNode(model, b);
  // Smooth ramps of the displacement u = −m a/K: X from 0 to p.x dy in 1 s, then Y from 0 to p.y dy.
  const s = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t - Math.sin(2 * Math.PI * t) / (2 * Math.PI)), rec = (amp: number, t0: number) => Array.from({ length: 401 }, (_, i) => { const t = i / 200; return [t, -amp * dy * K / (m * g) * s(t - t0)]; });
  const fs = (r: FEResult): number[] => { const l = r.nl!.links[0], n = l.d[0].length - 1; return [-l.f[1][n], l.f[0][n]]; };         // link y = global Y, link z = −X
  return {
    model, options: dynamic(node, { ground: [rec(p.x, 0), rec(p.y, 1), null] }),
    quantities: { fx: r => fs(r)[0], fy: r => fs(r)[1], corner: r => { const l = r.nl!.links[0], i = Math.round((l.d[0].length - 1) / 2); return -l.f[1][i]; } },
    reference: () => {
      // X alone: z = tanh(x). Then along Y: zy' = 1 − zy², zx' = −zx zy, so zy = tanh(y) and zx = tanh(x)/cosh(y).
      const Q = (1 - r0) * fy, zx = Math.tanh(p.x), f = (d: number, z: number) => r0 * k * d * dy + Q * z;
      return { corner: f(p.x, zx), fx: f(p.x, zx / Math.cosh(p.y)), fy: f(p.y, Math.tanh(p.y)) };
    },
  };
};
/** B72: a mass on three different springs under three ground motions at once. */
const nlThreeWay: Builder = (p): Built => {
  const m = 1000, T = [1, 0.7, 0.4], A = [0.2, 0.15, 0.3], Tg = [0.6, 1.1, 0.9], a = v(), b = v(0, 0, 0.2), k = T.map(t => m * (2 * Math.PI / t) ** 2), dt = p.dt, n = Math.round(3 / dt);
  // Link axes: x = global Z, y = global Y, z = −global X.
  const model = mk([link(a, b, [{ t: 'linear', k: k[2], c: 0 }, { t: 'linear', k: k[1], c: 0 }, { t: 'linear', k: k[0], c: 0 }], { id: 'Springs' }), pointMass(b, m)], [support(a, 'fixed'), support(b, 'rx ry rz')], []), node = nearestNode(model, b);
  const rec = (d: number) => Array.from({ length: n + 1 }, (_, i) => [i * dt, A[d] * Math.sin(2 * Math.PI * i * dt / Tg[d])]);
  // x'' + w² x = −A g sin(W t) from rest: x = −A g/(w² − W²) (sin Wt − (W/w) sin wt).
  const exact = (d: number, t: number) => { const w = 2 * Math.PI / T[d], W = 2 * Math.PI / Tg[d]; return -A[d] * g / (w * w - W * W) * (Math.sin(W * t) - W / w * Math.sin(w * t)); };
  return {
    model, options: dynamic(node, { ground: [rec(0), rec(1), rec(2)], dt }),
    quantities: Object.fromEntries(['ux', 'uy', 'uz'].map((q, d) => [q, (r: FEResult) => interp(r.nl!.t, r.nl!.nodes[0].u[d], 2.7)])),
    reference: () => Object.fromEntries(['ux', 'uy', 'uz'].map((q, d) => [q, exact(d, 2.7)])),
  };
};
Object.assign(BUILDERS, { nlBar, nlPureBending, nlSlip, nlCantilever, nlCollapse, nlPDelta, nlRCSection, nlPulse, nlDashpot, nlDamper, nlLoop, nlPendulum, nlImpact, nlBiaxial, nlThreeWay });
export type { Params };
