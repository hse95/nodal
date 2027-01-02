/**
 * Benchmark builders for bodies filled by the mesher (Mesh Solid), for loads and supports on their faces, for members that
 * continue into a solid, and for elastic-plastic solids. All references are closed-form solutions; they are written out below.
 */
import { v, V3 } from '../geom/vec';
import type { Mesh } from '../geom/mesh';
import { meshBox } from '../geom/mesh';
import { WORLD_XY } from '../geom/vec';
import { prism, revolveSolid } from '../geom/solids';
import { material, secRect, buildModel, Material, ElementPart, SupportPart, LoadPart, NodeMerger, SolidPart } from '../fe/model';
import { beamChain, support, pointLoad } from '../fe/parts';
import { meshSolid } from '../fe/tet/mesher';
import { solidsFromMesh } from '../fe/solid-mesh';
import { outerFaces, SolidQuantity } from '../fe/solid';
import { pickFaces, areaOf, FaceRule, CouplingPart } from '../fe/faces';
import { SolidFinder, quantityAt } from '../fe/solid-post';
import { nearestNode } from '../fe/post';
import type { AnalysisOptions } from '../fe/analysis';
import type { PlasticOptions, PlasticResult } from '../fe/solid-plastic';
import type { FEResult } from '../fe/system';
import { BUILDERS, keepParts } from './builders';
import type { Built, Builder } from './builders';

/** What acts on the face at the point `at`: one of the four. SI units. `hold` is written as in Support On Faces. */
export interface FaceAct { name: string; at: number[]; hold?: string; pressure?: number; force?: { f: number[]; m: number[] }; join?: { type: 'rigid' | 'distributing'; p: number[] } }
export interface BodySpec { shape: Mesh; size: number; curved?: number; through?: number; mat: Material; acts: FaceAct[] }
interface Rest { els?: ElementPart[]; sups?: SupportPart[]; loads?: LoadPart[] }

/** The model that the components Mesh Solid, Pick Solid Faces, Support On Faces and so on make of a body. */
function body(b: BodySpec, options: AnalysisOptions, quantities: Built['quantities'], o: { rest?: Rest; reference?: Built['reference']; plastic?: PlasticOptions; iterative?: boolean } = {}): Built {
  const g = meshSolid({ v: b.shape.v, f: b.shape.f, size: b.size, order: 10, curved: b.curved ?? 0, through: b.through ?? 2, angle: 30, most: 60000, local: [] }), els = solidsFromMesh(g, b.mat, 'V', 1), merger = new NodeMerger(1e-7), ids = els.map(e => ({ n: (e as SolidPart).pts.map(p => merger.find(p, true)) })), X = merger.coords, outer = outerFaces(ids);
  const sups: (SupportPart | CouplingPart)[] = [], loads: LoadPart[] = [];
  for (const a of b.acts) {
    const rule: FaceRule = { patch: { p: a.at, angle: 30 } }, hit = pickFaces(X, outer, rule); if (!hit.length) throw new Error(`No face at ${a.name}`);
    if (a.hold) {
      const nodes = areaOf(X, hit).nodes, P = (n: number, d: number) => X[3 * n + d], flat = [0, 1, 2].find(d => nodes.every(n => Math.abs(P(n, d) - P(nodes[0], d)) < 1e-9));
      const fix = a.hold === 'fixed' ? 'ux uy uz' : a.hold === 'normal' ? ['ux', 'uy', 'uz'][flat ?? -1] : a.hold; if (!fix) throw new Error('The benchmarks hold only faces across an axis this way'); for (const n of nodes) sups.push(support(v(P(n, 0), P(n, 1), P(n, 2)), fix));
    } else if (a.join) sups.push({ k: 'support', kind: 'couple', name: a.name, type: a.join.type, rule, p: v(...(a.join.p as [number, number, number])), ids: null, band: 0, summary: '' });
    else if (a.force) loads.push({ k: 'load', kind: 'resultant', rule, f: v(...(a.force.f as [number, number, number])), m: v(...(a.force.m as [number, number, number])), at: null, lc: 'LC1', summary: '' });
    else loads.push({ k: 'load', kind: 'face', p: v(), angle: 30, q: a.pressure!, dir: null, projected: false, rule, lc: 'LC1', summary: '' });
  }
  const r = o.rest ?? {}, tol = 1e-4; keepParts({ els: r.els ?? [], sups: r.sups ?? [], loads: r.loads ?? [], tol });
  const model = buildModel([...(r.els ?? []), ...els], [...(r.sups ?? []), ...sups], [...(r.loads ?? []), ...loads], tol); if (o.iterative) model.solver = { method: 'iterative', tol: 1e-10 };
  return { model, options, quantities, reference: o.reference, body: b, plastic: o.plastic };
}
const finders = new WeakMap<object, SolidFinder>();
const at = (r: FEResult, p: number[], q: SolidQuantity): number => { let f = finders.get(r.model); if (!f) finders.set(r.model, f = new SolidFinder(r.model)); const h = f.find(p); return h ? quantityAt(r.model, r.cases[0], h, q) : NaN; };
const steel = (E: number, nu: number, fy = 240e6) => material('Steel', E, nu, 7850, fy, 1.2e-5), C = Math.SQRT1_2, STATIC: AnalysisOptions = { kind: 'static' };
const profile = (...p: number[][]): V3[] => p.map(q => v(q[0], 0, q[1])), arc = (r: number, n: number, from = 0, to = Math.PI / 2): number[][] => Array.from({ length: n + 1 }, (_, i) => { const t = from + (to - from) * i / n; return [Math.abs(Math.cos(t)) < 1e-14 ? 0 : r * Math.cos(t), Math.abs(Math.sin(t)) < 1e-14 ? 0 : r * Math.sin(t)]; });

/** A quarter of a pipe of height h, in plane strain between its two ends. */
const ring = (a: number, b: number, h: number, size: number, mat: Material, p: number): BodySpec => ({ shape: revolveSolid(profile([a, 0], [b, 0], [b, h], [a, h]), v(), v(0, 0, 1), Math.PI / 2, 192), size, through: 1, mat, acts: [
  { name: 'cut across x', at: [0, (a + b) / 2, h / 2], hold: 'normal' }, { name: 'cut across y', at: [(a + b) / 2, 0, h / 2], hold: 'normal' }, { name: 'bottom', at: [(a + b) / 2 * C, (a + b) / 2 * C, 0], hold: 'normal' }, { name: 'top', at: [(a + b) / 2 * C, (a + b) / 2 * C, h], hold: 'normal' }, { name: 'inner face', at: [a * C, a * C, h / 2], pressure: p }] });
/** Lamé 1833: σr, σθ = K (1 ∓ b²/r²), K = p a²/(b² − a²); u = (1 + ν) K ((1 − 2ν) r + b²/r) / E in plane strain. */
const meshedPipe: Builder = p => {
  const { a, b } = p, K = p.p * a * a / (b * b - a * a), d = (r: FEResult, R: number) => Math.hypot(at(r, [R * C, R * C, p.h / 2], 'ux'), at(r, [R * C, R * C, p.h / 2], 'uy')), u = (R: number) => (1 + p.nu) * K * ((1 - 2 * p.nu) * R + b * b / R) / p.E, mid = (a + b) / 2;
  return body(ring(a, b, p.h, p.h, steel(p.E, p.nu), p.p), STATIC, { inner: r => d(r, a), outer: r => d(r, b), hoop: r => at(r, [1e-5, mid, p.h / 2], 'sxx'), radial: r => at(r, [1e-5, mid, p.h / 2], 'syy'), error: r => { let e = 0; for (const t of [0.15, 0.35, 0.6, 0.85]) { const R = a + t * (b - a); e = Math.max(e, Math.abs(at(r, [1e-5, R, p.h / 2], 'sxx') / (K * (1 + b * b / R / R)) - 1)); } return 1 + e; } }, { reference: () => ({ inner: u(a), outer: u(b), hoop: K * (1 + b * b / mid / mid), radial: K * (1 - b * b / mid / mid) }) });
};
/** An eighth of a hollow ball. Elastic: σθ = p a³/(b³ − a³) (1 + b³/2r³), u = p a³ r/(E (b³ − a³)) ((1 − 2ν) + (1 + ν) b³/2r³). */
const ball = (a: number, b: number, size: number, mat: Material, p: number): BodySpec => { const m = (a + b) / 2, k = 1 / Math.sqrt(3); return { shape: revolveSolid(profile(...arc(b, 32), ...arc(a, 32).reverse()), v(), v(0, 0, 1), Math.PI / 2, 128), size, mat, acts: [
  { name: 'cut across x', at: [0, m * C, m * C], hold: 'normal' }, { name: 'cut across y', at: [m * C, 0, m * C], hold: 'normal' }, { name: 'cut across z', at: [m * C, m * C, 0], hold: 'normal' }, { name: 'inner face', at: [a * k, a * k, a * k], pressure: p }] }; };
const meshedBall: Builder = p => {
  const { a, b } = p, K = p.p * a ** 3 / (b ** 3 - a ** 3), k = 1 / Math.sqrt(3), d = (r: FEResult, R: number) => Math.hypot(...(['ux', 'uy', 'uz'] as const).map(q => at(r, [R * k, R * k, R * k], q))), u = (R: number) => K * R / p.E * (1 - 2 * p.nu + (1 + p.nu) * b ** 3 / 2 / R ** 3), m = (a + b) / 2;
  return body(ball(a, b, p.h, steel(p.E, p.nu), p.p), STATIC, { inner: r => d(r, a * 1.0005), outer: r => d(r, b * 0.9995), hoop: r => at(r, [m * C, m * C, 1e-5], 'szz') }, { reference: () => ({ inner: u(a * 1.0005), outer: u(b * 0.9995), hoop: K * (1 + b ** 3 / 2 / m ** 3) }) });
};
/** A quarter of a plate 2L × 2W with a hole, in tension. Net factor 2 + (1 − d/W)³ on the net section (Heywood 1952, as in Peterson's Stress Concentration Factors). */
const meshedHole: Builder = p => {
  const { a, L, W, t } = p, s = p.s, out = [...arc(a, 48), [0, W], [L, W], [L, 0]], x = a / W;
  return body({ shape: prism(out, [], v(0, 0, 0), v(0, 0, t), v(1, 0, 0), v(0, 1, 0)), size: p.h, curved: 2 * Math.PI * a / p.around, through: 1, mat: steel(p.E, p.nu), acts: [{ name: 'cut across x', at: [0, W / 2, t / 2], hold: 'normal' }, { name: 'cut across y', at: [L / 2, 0, t / 2], hold: 'normal' }, { name: 'bottom', at: [L / 2, W / 2, 0], hold: 'normal' }, { name: 'end', at: [L, W / 2, t / 2], pressure: -s }] },
    STATIC, { edge: r => at(r, [1e-5, a * 1.0005, t / 2], 'sxx') / s, away: r => at(r, [1e-5, 2 * a, t / 2], 'sxx') / s }, { reference: () => ({ edge: (2 + (1 - x) ** 3) / (1 - x), away: 1 + 1 / 8 + 3 / 32 }) });
};
/** A quarter of a round bar with a small round hollow at its middle, in tension (Goodier 1933): (27 − 15ν)/(2 (7 − 5ν)) at the equator, −(3 + 15ν)/(2 (7 − 5ν)) at the poles. */
const meshedHollow: Builder = p => {
  const { a, R, H } = p, n = 7 - 5 * p.nu;
  return body({ shape: revolveSolid(profile([R, 0], [R, H], [0, H], ...arc(a, 24).reverse()), v(), v(0, 0, 1), Math.PI / 2, 96), size: p.h, curved: 2 * Math.PI * a / p.around, mat: steel(p.E, p.nu), acts: [{ name: 'cut across x', at: [0, R / 2, H / 2], hold: 'normal' }, { name: 'cut across y', at: [R / 2, 0, H / 2], hold: 'normal' }, { name: 'cut across z', at: [R / 2 * C, R / 2 * C, 0], hold: 'normal' }, { name: 'end', at: [R / 2 * C, R / 2 * C, H], pressure: -p.s }] },
    STATIC, { equator: r => at(r, [a * 1.001 * C, a * 1.001 * C, 1e-5], 'szz') / p.s, pole: r => at(r, [1e-5, 1e-5, a * 1.001], 'sxx') / p.s }, { iterative: true, reference: () => ({ equator: (27 - 15 * p.nu) / 2 / n, pole: -(3 + 15 * p.nu) / 2 / n }) });
};
/** Twist of a square bar: θ' = T / (β a⁴ G), largest shear T / (α a³), from the series of Saint-Venant (Timoshenko & Goodier, article 109). */
const meshedTwist: Builder = p => {
  const { a, L, T } = p, G = p.E / 2 / (1 + p.nu), odd = Array.from({ length: 12 }, (_, i) => 2 * i + 1), q = 1 - 8 / Math.PI ** 2 * odd.reduce((s, n) => s + 1 / n ** 2 / Math.cosh(n * Math.PI / 2), 0), beta = (1 - 192 / Math.PI ** 5 * odd.reduce((s, n) => s + Math.tanh(n * Math.PI / 2) / n ** 5, 0)) / 3, alpha = beta / q;
  const turn = (r: FEResult, z: number) => (at(r, [0, a / 4, z], 'ux') - at(r, [0, -a / 4, z], 'ux')) / (-a / 2);
  return body({ shape: meshBox({ ...WORLD_XY, o: v(-a / 2, -a / 2, 0) }, a, a, L), size: p.h, mat: steel(p.E, p.nu), acts: [{ name: 'held end', at: [0, 0, 0], hold: 'fixed' }, { name: 'free end', at: [0, 0, L], force: { f: [0, 0, 0], m: [0, 0, T] } }] },
    STATIC, { twist: r => (turn(r, 0.7 * L) - turn(r, 0.4 * L)) / (0.3 * L), shear: r => at(r, [a / 2 - 1e-6, 0, 0.55 * L], 'syz') }, { reference: () => ({ twist: T / (beta * a ** 4 * G), shear: T / (alpha * a ** 3) }) });
};
/** A cantilever whose first part is a solid and the rest a beam, against one beam with shear (ν = 0, so that the clamped face is plane): w = P L³/3EI + P L/(κGA), κ = 5/6. */
const beamIntoSolid: Builder = p => {
  const { a, L, L1, P } = p, mat = steel(p.E, 0), sec = secRect(a, a), I = a ** 4 / 12, G = p.E / 2, tip = v(L, 0, 0), type = p.rigid ? 'rigid' : 'distributing';
  return body({ shape: meshBox({ ...WORLD_XY, o: v(0, -a / 2, -a / 2) }, L1, a, a), size: p.h, mat, acts: [{ name: 'wall', at: [0, 0, 0], hold: 'fixed' }, { name: 'end of the beam', at: [L1, 0, 0], join: { type, p: [L1, 0, 0] } }] },
    STATIC, { down: r => -r.cases[0].u[6 * nearestNode(r.model, tip) + 2], turn: r => r.cases[0].u[6 * nearestNode(r.model, tip) + 4], twist: r => r.cases[0].u[6 * nearestNode(r.model, tip) + 3], stress: r => at(r, [L1 / 2, 0, a / 2 - 1e-6], 'sxx') },
    { rest: { els: beamChain(v(L1, 0, 0), tip, 4, mat, sec, { shear: true }), loads: [pointLoad(tip, v(0, 0, -P), v(p.T, 0, 0))] }, reference: () => ({ down: P * L ** 3 / 3 / p.E / I + P * L / (5 / 6 * G * a * a), turn: P * L * L / 2 / p.E / I, twist: p.T * L / (G * sec.J), stress: P * (L - L1 / 2) * a / 2 / I }) });
};
/** Limit pressure in plane strain 2/√3 σy ln(b/a), first yield at σy/√3 (1 − a²/b²); for a ball 2 σy ln(b/a) and 2/3 σy (1 − a³/b³) (Hill, The Mathematical Theory of Plasticity, 1950, chapter V). */
const plasticInfo = (r: FEResult) => (r as PlasticResult).plastic;
const plasticPipe: Builder = p => body(ring(p.a, p.b, p.h, p.h, steel(p.E, p.nu, p.fy), p.p), STATIC, { limit: r => plasticInfo(r).reached * p.p, first: r => plasticInfo(r).first * p.p }, { plastic: { steps: 10, hardening: 0 }, reference: () => ({ limit: 2 / Math.sqrt(3) * p.fy * Math.log(p.b / p.a), first: p.fy / Math.sqrt(3) * (1 - p.a ** 2 / p.b ** 2) }) });
const plasticBall: Builder = p => body(ball(p.a, p.b, p.h, steel(p.E, p.nu, p.fy), p.p), STATIC, { limit: r => plasticInfo(r).reached * p.p, first: r => plasticInfo(r).first * p.p }, { plastic: { steps: 10, hardening: 0 }, reference: () => ({ limit: 2 * p.fy * Math.log(p.b / p.a), first: 2 / 3 * p.fy * (1 - p.a ** 3 / p.b ** 3) }) });
/**
 * Lamé's vibration of a free block a × a × any height: u = (cos(πx/a) sin(πy/a), −sin(πx/a) cos(πy/a), 0) leaves all faces free of
 * stress and has the frequency √(G/2ρ) / a, whatever Poisson's ratio. A quarter of it, held at its planes of symmetry.
 */
const lameBlock: Builder = p => {
  const { a, H } = p, h = a / 2, ref = Math.sqrt(p.E / 2 / (1 + p.nu) / 2 / 7850) / a;
  return body({ shape: meshBox(WORLD_XY, h, h, H), size: p.h, mat: steel(p.E, p.nu), acts: [{ name: 'cut across x', at: [0, h / 2, H / 2], hold: 'normal' }, { name: 'cut across y', at: [h / 2, 0, H / 2], hold: 'normal' }, { name: 'bottom', at: [h / 2, h / 2, 0], hold: 'normal' }] }, { kind: 'modal', modes: 6 }, { frequency: r => r.modes.reduce((m, q) => (Math.abs(q.value - ref) < Math.abs(m - ref) ? q.value : m), Infinity) }, { reference: () => ({ frequency: ref }) });
};
Object.assign(BUILDERS, { meshedPipe, meshedBall, meshedHole, meshedHollow, meshedTwist, beamIntoSolid, plasticPipe, plasticBall, lameBlock });
