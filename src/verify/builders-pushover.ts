/**
 * Benchmark builders for plastic hinges and pushover (version 0.6). The references are the collapse loads of
 * simple plastic theory (rigid–perfectly plastic, first order), which the event-to-event pushover must reproduce
 * exactly when hinges can form at the critical sections, and closed forms for the hinge laws.
 */
import { v, V3 } from '../geom/vec';
import { material, secRect, ElementPart, SupportPart, LoadPart, HingeProps, BeamPart } from '../fe/model';
import { beamChain, support, pointLoad, lineLoad } from '../fe/parts';
import { nearestNode } from '../fe/post';
import type { Builder, Built } from './builders';
import { mk, BUILDERS } from './builders';
import type { FEResult } from '../fe/system';

const hinged = (els: ElementPart[], h: HingeProps): ElementPart[] => els.map(e => (e.kind === 'beam' ? { ...e, hinge: { ...h } } as BeamPart : e));
/** Every node of a model in the X–Z plane is held out of that plane. */
function inPlane(els: ElementPart[]): SupportPart[] {
  const seen = new Set<string>(), out: SupportPart[] = [];
  for (const e of els) if (e.kind === 'beam') for (const p of [e.a, e.b]) { const k = `${p.x.toFixed(9)},${p.z.toFixed(9)}`; if (!seen.has(k)) { seen.add(k); out.push(support(p, 'uy rx rz')); } }
  return out;
}
const steps = (r: FEResult) => r.pushover?.steps ?? [];
const pushSteps = (r: FEResult) => steps(r).slice(r.pushover?.gravitySteps ?? 0);
/** Load factor at the first hinge event of the push, and at the end of the analysis. */
const firstHinge = (r: FEResult) => pushSteps(r).find(s => s.events.length)?.lambda ?? NaN;
const last = (r: FEResult) => { const s = steps(r); return s.length ? s[s.length - 1].lambda : NaN; };
const mechanism = (r: FEResult) => (/mechanism/.test(r.pushover?.stop ?? '') ? 1 : 0);

/** Fixed–fixed beam (case 1) or propped cantilever (case 2) under a uniform load of 1 N/m, pushed at a span node. */
export const plasticBeam: Builder = (p): Built => {
  const L = p.L, kc = Math.round(p.case ?? 1), mat = material('Steel', p.E, 0.3, 0, p.fy, 0), sec = secRect(p.b, p.d);
  let els: ElementPart[], ctrl: V3;
  if (kc === 1) { els = beamChain(v(0, 0, 0), v(L, 0, 0), Math.round(p.n ?? 8), mat, sec); ctrl = v(L / 2, 0, 0); }
  else if (p.uniform) { els = beamChain(v(0, 0, 0), v(L, 0, 0), Math.round(p.n ?? 20), mat, sec); ctrl = v(L / 2, 0, 0); }
  else {
    // A node at the sagging hinge of the collapse mechanism, (√2 − 1) L from the prop.
    const xh = (2 - Math.SQRT2) * L;
    els = [...beamChain(v(0, 0, 0), v(xh, 0, 0), 6, mat, sec), ...beamChain(v(xh, 0, 0), v(L, 0, 0), 4, mat, sec)]; ctrl = v(xh, 0, 0);
  }
  els = hinged(els, { my: 0, mz: 0, kh: 0, pm: 0 });
  const sups = [...inPlane(els), support(v(0, 0, 0), 'fixed'), support(v(L, 0, 0), kc === 1 ? 'fixed' : 'ux uy uz')];
  const model = mk(els, sups, [lineLoad(v(0, 0, -1), undefined, { lc: 'W' })]);
  return {
    model, options: { kind: 'pushover', pattern: 'W', direction: '-z', control: nearestNode(model, ctrl), target: L / 5 },
    quantities: { firstHinge, collapse: last, mechanism },
  };
};

/** Fixed-base portal frame (span L, height h): horizontal H at the left top corner and vertical V at midspan, increased together. */
export const plasticPortal: Builder = (p): Built => {
  const L = p.L, h = p.h, mat = material('Steel', p.E, 0.3, 0, p.fy, 0), sec = secRect(p.b, p.d);
  const B = v(0, 0, h), C = v(L / 2, 0, h), D = v(L, 0, h);
  const els = hinged([...beamChain(v(0, 0, 0), B, 4, mat, sec), ...beamChain(B, C, 4, mat, sec), ...beamChain(C, D, 4, mat, sec), ...beamChain(v(L, 0, 0), D, 4, mat, sec)], { my: 0, mz: 0, kh: 0, pm: 0 });
  const sups = [...inPlane(els), support(v(0, 0, 0), 'fixed'), support(v(L, 0, 0), 'fixed')];
  const model = mk(els, sups, [pointLoad(B, v(p.H, 0, 0), v(), 'P'), pointLoad(C, v(0, 0, -p.V), v(), 'P')]);
  // Push at the node that moves most in the governing mechanism: midspan downwards for the beam mechanism, the top sideways otherwise.
  const beamMode = 8 / (p.V * L) < Math.min(4 / (p.H * h), 6 / (p.H * h + p.V * L / 2));
  return {
    model, options: { kind: 'pushover', pattern: 'P', direction: beamMode ? '-z' : 'x', control: nearestNode(model, beamMode ? C : D), target: h / 5 },
    quantities: { collapse: last, mechanism },
  };
};

/** Critical sections of the two-storey frame, as linear forms in [θ1, θ2, β1, β2, φB, φE, φG, φJ]. */
const TWO_STOREY_HINGES = [
  [1, 0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, -1, 0, 0, 0], [0, 1, 0, 0, -1, 0, 0, 0], [0, 0, 1, 0, -1, 0, 0, 0], [0, 0, 2, 0, 0, 0, 0, 0],
  [0, 0, 1, 0, 0, 1, 0, 0], [1, 0, 0, 0, 0, -1, 0, 0], [0, 1, 0, 0, 0, -1, 0, 0], [0, 1, 0, 0, 0, 0, -1, 0], [0, 0, 0, 1, 0, 0, -1, 0], [0, 0, 0, 2, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1], [0, 1, 0, 0, 0, 0, 0, -1],
];
/**
 * Collapse load factor of the two-storey, one-bay frame by the kinematic theorem: the hinge rotations at the 14
 * critical sections are linear in eight mechanism variables (storey sways θ1, θ2; beam rotations β1, β2; joint
 * rotations φ), the external work is 1, and the plastic dissipation Mp Σ|θi| is minimized. The minimum lies at a
 * vertex where 7 of the 14 rotations vanish, so every such set is tried (3432 small linear systems).
 */
export function twoStoreyCollapse(h: number, L: number, H: number, V: number, Mp: number): number {
  const W = [2 * H * h, H * h, V * L / 2, V * L / 2, 0, 0, 0, 0];
  let best = Infinity;
  const pick = (k: number, start: number, chosen: number[]) => {
    if (chosen.length === k) {
      const A = [...chosen.map(i => [...TWO_STOREY_HINGES[i]]), [...W]], b = [0, 0, 0, 0, 0, 0, 0, 1];
      const x = solve8(A, b);
      if (!x) return;
      let D = 0; for (const row of TWO_STOREY_HINGES) D += Math.abs(row.reduce((s, c, j) => s + c * x[j], 0));
      if (Mp * D < best) best = Mp * D;
      return;
    }
    for (let i = start; i < TWO_STOREY_HINGES.length; i++) pick(k, i + 1, [...chosen, i]);
  };
  pick(7, 0, []);
  return best;
}
/** Gaussian elimination with partial pivoting; null for a singular system. */
function solve8(A: number[][], b: number[]): number[] | null {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

/** Two-storey, one-bay frame with fixed bases: H at both left joints, V at both beam midspans, increased together. */
export const twoStorey: Builder = (p): Built => {
  const L = p.L, h = p.h, mat = material('Steel', p.E, 0.3, 0, p.fy, 0), sec = secRect(p.b, p.d), Mp = p.fy * p.b * p.d ** 2 / 4;
  const A = v(0, 0, 0), F = v(L, 0, 0), B = v(0, 0, h), E = v(L, 0, h), C = v(L / 2, 0, h), G = v(0, 0, 2 * h), J = v(L, 0, 2 * h), I = v(L / 2, 0, 2 * h);
  const n = Math.round(p.n ?? 4);
  const els = hinged([
    ...beamChain(A, B, n, mat, sec), ...beamChain(F, E, n, mat, sec), ...beamChain(B, G, n, mat, sec), ...beamChain(E, J, n, mat, sec),
    ...beamChain(B, C, n, mat, sec), ...beamChain(C, E, n, mat, sec), ...beamChain(G, I, n, mat, sec), ...beamChain(I, J, n, mat, sec),
  ], { my: 0, mz: 0, kh: 0, pm: 0 });
  const sups = [...inPlane(els), support(A, 'fixed'), support(F, 'fixed')];
  const loads: LoadPart[] = [pointLoad(B, v(p.H, 0, 0), v(), 'P'), pointLoad(G, v(p.H, 0, 0), v(), 'P'), pointLoad(C, v(0, 0, -p.V), v(), 'P'), pointLoad(I, v(0, 0, -p.V), v(), 'P')];
  const model = mk(els, sups, loads);
  return {
    model, options: { kind: 'pushover', pattern: 'P', direction: 'x', control: nearestNode(model, G), target: h / 4 },
    quantities: { collapse: last, firstHinge, mechanism },
    reference: () => ({ collapse: twoStoreyCollapse(h, L, p.H, p.V, Mp) }),
  };
};

/**
 * Hinge laws on a cantilever of length L. Case 1: horizontal, tip load downwards, bilinear hinge (hardening Kh) at
 * the support; the load factor at the target tip displacement. Cases 2 and 3: vertical column with a gravity
 * compression N = ratio · Py, then a horizontal tip load; the collapse load with the axial force interaction
 * 1 (wide flange) or 2 (rectangle).
 */
export const hingeLaws: Builder = (p): Built => {
  const L = p.L, kc = Math.round(p.case ?? 1), mat = material('Steel', p.E, 0.3, 0, p.fy, 0), sec = secRect(p.b, p.d);
  if (kc === 1) {
    const tip = v(L, 0, 0), els = hinged(beamChain(v(0, 0, 0), tip, 4, mat, sec), { my: 0, mz: 0, kh: p.kh, pm: 0 });
    const model = mk(els, [...inPlane(els), support(v(0, 0, 0), 'fixed')], [pointLoad(tip, v(0, 0, -1), v(), 'P')]);
    return { model, options: { kind: 'pushover', pattern: 'P', direction: '-z', control: nearestNode(model, tip), target: p.target }, quantities: { atTarget: last } };
  }
  const top = v(0, 0, L), els = hinged(beamChain(v(0, 0, 0), top, 4, mat, sec), { my: 0, mz: 0, kh: 0, pm: kc === 2 ? 1 : 2 });
  const N = p.ratio * sec.A * p.fy;
  const model = mk(els, [...inPlane(els), support(v(0, 0, 0), 'fixed')], [pointLoad(top, v(0, 0, -N), v(), 'G'), pointLoad(top, v(1, 0, 0), v(), 'P')]);
  return { model, options: { kind: 'pushover', gravity: 'G', pattern: 'P', direction: 'x', control: nearestNode(model, top), target: L / 10 }, quantities: { collapse: last, mechanism } };
};

Object.assign(BUILDERS, { plasticBeam, plasticPortal, twoStorey, hingeLaws });
