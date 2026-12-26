/**
 * Benchmark builders for influence lines (version 0.15): a simple beam, a two-span continuous beam and a parallel-chord
 * truss, each compared with the exact influence ordinates. The model of a benchmark carries one load of P at the
 * position that gives the largest response, so its ordinary static result must equal P times the largest ordinate.
 */
import { v, V3 } from '../geom/vec';
import { material, secGeneric, ElementPart, SupportPart } from '../fe/model';
import { beam, beamChain, support, pointLoad } from '../fe/parts';
import { influenceLine, InfluenceResult } from '../fe/influence';
import { memberForces } from '../fe/post';
import type { FEResult } from '../fe/system';
import { BUILDERS, mk } from './builders';
import type { Builder, Params } from './builders';

const mat = (p: Params) => material('Test material', p.E ?? 210e9, 0.3, 0, 355e6, 0), sec = (p: Params) => secGeneric('Test section', p.A ?? 5e-3, p.I ?? 4e-5, p.I ?? 4e-5, 2e-6);
const line = (r: FEResult, response: string, at: V3, ids?: string[]): InfluenceResult => influenceLine(r.model, { response, at, ids, positions: 120 });
/** Ordinate at distance x along the path; `side` picks the value just before or just after a jump. */
export function ordinate(l: InfluenceResult, x: number, side: 'before' | 'after' = 'before'): number {
  const eps = 1e-7 * l.length, hit = l.s.map((s, i) => (Math.abs(s - x) < eps ? i : -1)).filter(i => i >= 0);
  if (hit.length) return l.value[side === 'before' ? hit[0] : hit[hit.length - 1]];
  const i = l.s.findIndex(s => s > x), t = (x - l.s[i - 1]) / (l.s[i] - l.s[i - 1]);
  return l.value[i - 1] + t * (l.value[i] - l.value[i - 1]);
}
/** Largest difference between the computed line and a formula, over all load positions. */
const worst = (l: InfluenceResult, f: (x: number, i: number) => number): number => Math.max(...l.s.map((x, i) => Math.abs(l.value[i] - f(x, i))));

/** Simply supported beam of span L; the section is at a. */
const ilSimple: Builder = p => {
  const L = p.L, a = p.a, els = beamChain(v(0, 0, 0), v(L, 0, 0), Math.round(p.n ?? 4), mat(p), sec(p), { id: 'beam' });
  return {
    model: mk(els, [support(v(0, 0, 0), 'ux uy uz rx'), support(v(L, 0, 0), 'uy uz')], [pointLoad(v(a, 0, 0), v(0, 0, -p.P))]), options: { kind: 'static' },
    quantities: {
      momentPeak: r => ordinate(line(r, 'moment', v(a, 0, 0)), a),
      momentLine: r => worst(line(r, 'moment', v(a, 0, 0)), x => (x <= a ? x * (L - a) / L : a * (L - x) / L)),
      shearBefore: r => ordinate(line(r, 'shear', v(a, 0, 0)), a, 'before'),
      shearAfter: r => ordinate(line(r, 'shear', v(a, 0, 0)), a, 'after'),
      reactionLine: r => worst(line(r, 'reaction', v(0, 0, 0)), x => 1 - x / L),
      deflectionLine: r => { const EI = p.E * p.I; return worst(line(r, 'deflection', v(a, 0, 0)), x => { const [s, b] = x <= a ? [x, L - a] : [L - x, a]; return -b * s * (L * L - b * b - s * s) / (6 * EI * L); }) * EI / L ** 3; },
      staticMoment: r => { const e = r.model.beams.findIndex(b => Math.abs(r.model.nodes[3 * b.n[0]] - a) < 1e-9); return memberForces(r.model, r.cases[0], e, 0)[4] / p.P; },
    },
  };
};
/** Two equal spans L on three supports: moment over and reaction at the middle support. */
const ilTwoSpan: Builder = p => {
  const L = p.L, els = beamChain(v(0, 0, 0), v(2 * L, 0, 0), Math.round(p.n ?? 8), mat(p), sec(p), { id: 'beam' }), B = v(L, 0, 0);
  // Three-moment equation with a load of 1 at x in one span: M_B = −x (L² − x²)/(4L²), measured from the outer support.
  const MB = (x: number) => { const s = x <= L ? x : 2 * L - x; return -s * (L * L - s * s) / (4 * L * L); };
  return {
    model: mk(els, [support(v(0, 0, 0), 'ux uy uz rx'), support(B, 'uy uz'), support(v(2 * L, 0, 0), 'uy uz')], [pointLoad(v(L / 2, 0, 0), v(0, 0, -p.P))]), options: { kind: 'static' },
    quantities: {
      momentLine: r => worst(line(r, 'moment', B), MB) / L,
      momentAtHalf: r => ordinate(line(r, 'moment', B), L / 2),
      reactionLine: r => worst(line(r, 'reaction', B), x => { const s = x <= L ? x : 2 * L - x; return s / L - 2 * MB(x) / L; }),
      reactionAtHalf: r => ordinate(line(r, 'reaction', B), L / 2),
      staticReaction: r => r.cases[0].reactions[6 * r.model.supports[1].node + 2] / p.P,
    },
  };
};
/** Pratt truss of n panels (even), loaded on the bottom chord; forces by the method of sections. */
const ilTruss: Builder = p => {
  const n = Math.round(p.n), d = p.d, h = p.h, m = mat(p), s = sec(p), els: ElementPart[] = [], B = (i: number) => v(i * d, 0, 0), T = (i: number) => v(i * d, 0, h), bar = (a: V3, b: V3, id: string) => els.push(beam(a, b, m, s, { type: 'truss', id }));
  for (let i = 0; i < n; i++) bar(B(i), B(i + 1), 'deck');
  for (let i = 1; i < n - 1; i++) bar(T(i), T(i + 1), `top${i}`);
  for (let i = 1; i < n; i++) bar(B(i), T(i), `post${i}`);
  bar(B(0), T(1), 'end0'); bar(B(n), T(n - 1), 'end1');
  for (let i = 1; i < n / 2; i++) { bar(T(i), B(i + 1), `diag${i}`); bar(T(n - i), B(n - i - 1), `diagR${i}`); }
  const sup: SupportPart[] = [support(B(0), 'ux uy uz'), support(B(n), 'uy uz')];
  for (let i = 1; i < n; i++) sup.push(support(B(i), 'uy'), support(T(i), 'uy'));
  const c = n / 2, L = n * d, mid = (i: number) => v((i + 0.5) * d, 0, h), MatC = (x: number) => (x <= c * d ? x * (L - c * d) / L : c * d * (L - x) / L);
  // Diagonal of panel c−1: its vertical component is the panel shear, which is linear between the joints of the panel.
  const k = c - 1, sin = h / Math.hypot(d, h), shear = (x: number) => { const a = k * d, b = (k + 1) * d, at = (q: number) => (q <= a ? -q / L : 1 - q / L); return x <= a || x >= b ? at(x) : at(a) + (x - a) / d * ((1 - b / L) - at(a)); };
  return {
    model: mk(els, sup, [pointLoad(B(c), v(0, 0, -p.P))]), options: { kind: 'static' },
    quantities: {
      topPeak: r => ordinate(line(r, 'axial', mid(c - 1), ['deck']), c * d),
      topLine: r => worst(line(r, 'axial', mid(c - 1), ['deck']), x => -MatC(x) / h),
      diagLine: r => worst(line(r, 'axial', v((k + 0.5) * d, 0, h / 2), ['deck']), x => shear(x) / sin),
      staticTop: r => memberForces(r.model, r.cases[0], r.model.beams.findIndex(b => b.id === `top${c - 1}`), 0)[0] / p.P,
    },
  };
};
Object.assign(BUILDERS, { ilSimple, ilTwoSpan, ilTruss });
