/**
 * Benchmark builders for the settings that a new component has, and for numbers that are not finite (version 0.25.1). The
 * earlier benchmarks used fine meshes, symmetric sections and load levels that happened to work, and so they missed four errors.
 */
import { v } from '../geom/vec';
import { material, secAngle, secTube, FEModel } from '../fe/model';
import { beamChain, support, pointLoad, lineLoad } from '../fe/parts';
import { analysisSteps, AnalysisOptions } from '../fe/analysis';
import { runSerial } from '../fe/parallel';
import { memberForces, memberDeflected } from '../fe/post';
import type { Built, Builder } from './builders';
import { mk, uAt, BUILDERS } from './builders';

const steel = (E: number) => material('Steel', E, 0.3, 7850, 355e6, 1.2e-5);
/** One element per member, as the Beam component makes it. Ends: 1 pinned–pinned, 2 cantilever, 3 fixed–pinned, 4 fixed–fixed. */
const defaultColumn: Builder = (p): Built => {
  const sec = secTube(p.d, p.t), top = v(0, 0, p.L), bc = Math.round(p.bc);
  const model = mk(beamChain(v(), top, 1, steel(p.E), sec), [support(v(), bc === 1 ? 'ux uy uz rz' : 'fixed'), ...(bc === 2 ? [] : [support(top, bc === 4 ? 'ux uy rx ry rz' : 'ux uy')])], [pointLoad(top, v(0, 0, -1))]);
  return { model, options: { kind: 'buckling', modes: 4 }, quantities: { ratio: r => r.modes[0].value / (Math.PI ** 2 * p.E * sec.Iy / p.L ** 2) } };
};
/** A column that runs on as a tie over its upper support: compression P in the first span L, tension `beta` P in the second. Buckles when φ²/(1 − φ cot φ) + the stiffness of the tie is zero, φ² = PL²/EI. */
const columnAndTie: Builder = (p): Built => {
  const sec = secTube(p.d, p.t), EI = p.E * sec.Iy, L = p.L, q = p.rL, a = v(), b = v(L, 0, 0), c = v(L * (1 + q), 0, 0), model = mk([...beamChain(a, b, 1, steel(p.E), sec, { id: 'column' }), ...beamChain(b, c, 1, steel(p.E), sec, { id: 'tie' })], [support(a, 'uy uz rx rz'), support(b, 'uy uz rz'), support(c, 'ux uy uz rz')], [pointLoad(a, v(1000, 0, 0)), pointLoad(b, v(-1000 * (1 + p.beta), 0, 0))]);
  const f = (x: number) => x * x / (1 - x / Math.tan(x)), t = (x: number) => x * x / (x / Math.tanh(x) - 1), g = (k: number) => f(Math.sqrt(k)) + t(Math.sqrt(p.beta * k) * q) / q; let lo = Math.PI ** 2 * 1.0001, hi = 20.19; for (let i = 0; i < 80; i++) { const m = (lo + hi) / 2; if (g(m) > 0) lo = m; else hi = m; }
  return { model, options: { kind: 'buckling', modes: 2 }, quantities: { load: r => r.modes[0].value * 1000 * L * L / EI }, reference: () => ({ load: lo }) };
};
/** Beam between two supports that cannot move, under a uniform load, large deflections: it hangs into tension. The tension follows from the stretch of the exact beam-column curve. */
const heldBeam: Builder = (p): Built => {
  const sec = secTube(p.d, p.t), EI = p.E * sec.Iy, EA = p.E * sec.A, L = p.L, ends = 'ux uy uz rx rz', model = mk(beamChain(v(), v(L, 0, 0), 1, steel(p.E), sec), [support(v(), ends), support(v(L, 0, 0), ends)], [lineLoad(v(0, 0, -p.w))]);
  // w'(x) of a pinned beam under the load and the tension N; N L/EA = ½ ∫ w'² dx.
  const slope = (N: number, x: number) => { const k = Math.sqrt(N / EI); return p.w / N * (L / 2 - x) - p.w / (N * k) * Math.sinh(k * (L / 2 - x)) / Math.cosh(k * L / 2); }, gap = (N: number) => { let s = 0; const n = 400; for (let i = 0; i <= n; i++) s += (i === 0 || i === n ? 1 : i % 2 ? 4 : 2) * slope(N, i * L / n) ** 2; return s * L / n / 3 / 2 - N * L / EA; };
  let lo = 1, hi = 1e7; for (let i = 0; i < 80; i++) { const m = Math.sqrt(lo * hi); if (gap(m) > 0) lo = m; else hi = m; } const k = Math.sqrt(lo / EI);
  return { model, options: { kind: 'nonlinear', steps: 5 }, quantities: { tension: r => memberForces(model, r.cases[0], 0, L / 2)[0], moment: r => Math.abs(memberForces(model, r.cases[0], 0, L / 2)[4]) }, reference: () => ({ tension: lo, moment: p.w / k ** 2 * (1 - 1 / Math.cosh(k * L / 2)) }) };
};
/** Tip movement of a cantilever column by the exact elastica EI θ'' + P sin θ + H cos θ = 0 (shooting, Runge–Kutta). */
export function elasticaColumn(P: number, H: number, L: number, EI: number): number {
  const go = (k0: number, N: number): [number, number] => { let t = 0, k = k0, x = 0; const h = L / N, f = (q: number) => -(P * Math.sin(q) + H * Math.cos(q)) / EI; for (let i = 0; i < N; i++) { const a = k, e = f(t), b = k + h / 2 * e, g = f(t + h / 2 * a), c = k + h / 2 * g, m = f(t + h / 2 * b), d = k + h * m, s = f(t + h * c); x += h * Math.sin(t + h / 2 * a); t += h / 6 * (a + 2 * b + 2 * c + d); k += h / 6 * (e + 2 * g + 2 * m + s); } return [k, x]; };
  let a = 1e-7, lo = 0, hi = 0, prev = go(a, 300)[0]; for (let q = 1e-6; q < 5; q *= 1.05) { const y = go(q, 300)[0]; if (y * prev < 0) { lo = a; hi = q; break; } a = q; prev = y; }
  for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; if (go(m, 3000)[0] * go(lo, 3000)[0] <= 0) hi = m; else lo = m; }
  return go(lo, 3000)[1];
}
const loadedColumn: Builder = (p): Built => {
  const sec = secTube(p.d, p.t), top = v(0, 0, p.L), n = Math.round(p.n), model = mk(beamChain(v(), top, n, steel(p.E), sec), [support(v(), 'fixed')], [pointLoad(top, v(p.share * p.P, 0, -p.P))]);
  return { model, options: { kind: 'nonlinear', steps: Math.round(p.steps) }, quantities: { tip: r => uAt(r, top, 0), loadFactor: r => r.path?.[r.path.length - 1][0] ?? NaN }, reference: () => ({ tip: elasticaColumn(p.P, p.share * p.P, p.L, p.E * sec.Iy) }) };
};
const angleCantilever: Builder = (p): Built => {
  const sec = secAngle(p.h, p.b, p.t), tip = v(p.L, 0, 0), model = mk(beamChain(v(), tip, 1, steel(p.E), sec), [support(v(), 'fixed')], [pointLoad(tip, v(0, 0, -p.P))]);
  const I = sec.Iyz ?? 0, D = sec.Iy * sec.Iz - I * I, k = p.P * p.L ** 3 / (3 * p.E);
  return { model, options: { kind: 'static' }, quantities: { down: r => -uAt(r, tip, 2), side: r => Math.abs(uAt(r, tip, 1)) }, reference: () => ({ down: k * sec.Iz / D, side: k * Math.abs(I) / D }) };
};
/** Simple span of one element under a uniform load w and an axial force of `share` times its Euler load, tension positive. Exact beam-column formulas. */
const axialSpan: Builder = (p): Built => {
  const sec = secTube(p.d, p.t), EI = p.E * sec.Iy, N = p.share * Math.PI ** 2 * EI / p.L ** 2, model = mk(beamChain(v(), v(p.L, 0, 0), 1, steel(p.E), sec), [support(v(), 'ux uy uz rx'), support(v(p.L, 0, 0), 'uy uz')], [pointLoad(v(p.L, 0, 0), v(N, 0, 0)), lineLoad(v(0, 0, -p.w))]);
  const k = Math.sqrt(Math.abs(N) / EI), c = N > 0 ? 1 - 1 / Math.cosh(k * p.L / 2) : 1 / Math.cos(k * p.L / 2) - 1, M = p.w / k ** 2 * c, first = p.w * p.L ** 2 / 8;
  return { model, options: p.nonlinear ? { kind: 'nonlinear', steps: 5 } : { kind: 'second-order' }, quantities: { moment: r => memberForces(model, r.cases[0], 0, p.L / 2)[4], deflection: r => -memberDeflected(model, r.cases[0], 0, 0.5).z }, reference: () => ({ moment: M, deflection: N > 0 ? (first - M) / N : (M - first) / -N }) };
};
/** Cantilever of n elements under a load that grows from zero at the support to w at the tip. */
const growingLoad: Builder = (p): Built => {
  const sec = secTube(p.d, p.t), tip = v(p.L, 0, 0), model = mk(beamChain(v(), tip, Math.round(p.n), steel(p.E), sec), [support(v(), 'fixed')], [lineLoad(v(), v(0, 0, -p.w))]);
  return { model, options: { kind: 'static' }, quantities: { moment: r => Math.abs(r.cases[0].reactions[4]), deflection: r => -uAt(r, tip, 2) }, reference: () => ({ moment: p.w * p.L ** 2 / 3, deflection: 11 * p.w * p.L ** 4 / (120 * p.E * sec.Iy) }) };
};
/** Counts the analyses that refuse a model with one number that is not finite. */
const notFinite: Builder = (p): Built => {
  const top = v(0, 0, p.L), model = mk(beamChain(v(), top, 2, steel(p.E), secTube(p.d, p.t)), [support(v(), 'fixed')], [pointLoad(top, v(1000, 0, -5000))]);
  const kinds: AnalysisOptions[] = [{ kind: 'static' }, { kind: 'second-order' }, { kind: 'buckling' }, { kind: 'modal' }, { kind: 'nonlinear' }];
  const refused = (spoil: (m: FEModel) => void) => () => kinds.filter(o => { const m = structuredClone(model); spoil(m); try { runSerial(analysisSteps(m, o)); return false; } catch (e) { return /not a number|infinite/.test((e as Error).message); } }).length;
  return { model, options: { kind: 'static' }, quantities: { accepted: () => kinds.filter(o => { try { runSerial(analysisSteps(structuredClone(model), o)); return true; } catch { return false; } }).length, load: refused(m => { const l = m.loads[0]; if (l.t === 'node') l.f[2] = NaN; }), section: refused(m => { m.sections[0].Iy = NaN; }), material: refused(m => { m.materials[0].E = Infinity; }), point: refused(m => { m.nodes[3] = NaN; }) } };
};
Object.assign(BUILDERS, { defaultColumn, loadedColumn, angleCantilever, notFinite, axialSpan, growingLoad, columnAndTie, heldBeam });
