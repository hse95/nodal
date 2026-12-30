/**
 * Models of laboratory tests. Every input is a measured value from the publication of the test, or a rule that is written
 * down in the data file; nothing is fitted to the measured response.
 */
import { v } from '../geom/vec';
import type { V3 } from '../geom/vec';
import { material, secRect, secRectHollow } from '../fe/model';
import type { ElementPart, FEModel, FiberSection } from '../fe/model';
import { beam, beamChain, support, pointLoad } from '../fe/parts';
import { nearestNode } from '../fe/post';
import { outlineFibers, rcRect, rectBars, steelLaw } from '../fe/fiber';
import type { Bars } from '../fe/fiber';
import { mander } from '../fe/uniaxial';
import { mk } from '../verify/builders';
import { runAnalysis } from '../fe/analysis';
import type { AnalysisOptions } from '../fe/analysis';

export type Params = Record<string, number>;
/** Displacement [mm] and force [kN] of the computed response, as the test reports them. */
export interface Response { d: number[]; f: number[]; notes: string[]; complete: boolean }
export type ExperimentBuilder = (p: Params, protocol?: number[]) => Response;

const fibered = (els: ElementPart[], fiber: FiberSection): ElementPart[] => els.map(e => (e.kind === 'beam' ? { ...e, fiber } : e));
const solve = (model: FEModel, o: AnalysisOptions, fScale: number, dScale: number): Response => {
  const r = runAnalysis(model, o), nl = r.nl!;
  return { d: nl.disp!.map(x => x * 1000 * dScale), f: nl.t.map(x => x * fScale), notes: r.messages, complete: !(r.messages).some(w => /stopped|not converge/i.test(w)) };
};
/** Plastic hinge length of Paulay and Priestley (1992): 0.08 L + 0.022 fy db [m, MPa]. */
export const hingeLength = (L: number, fy: number, db: number): number => 0.08 * L + 0.022 * fy * db;

/** Cantilever (or half of a double-ended specimen) with a constant axial load, cycled at its tip through the displacements of the test [mm]. */
export const rcColumn: ExperimentBuilder = (p, protocol = []) => {
  const b = p.b / 1000, h = p.h / 1000, L = p.L / 1000, dh = p.hoop / 1000, db = p.bar / 1000, c = p.clearCover / 1000 + dh / 2, ab = Math.PI * db * db / 4, ah = Math.PI * dh * dh / 4, fc = p.fc * 1e6;
  const bars = rectBars(b, h, c + (dh + db) / 2, p.top, ab, p.top, ab, p.side, ab), bc = b - 2 * c, dc = h - 2 * c, s = p.spacing / 1000, gap = (b - 2 * (c + (dh + db) / 2)) / (p.top - 1) - db;
  const m = mander(fc, 0.002, p.esu ?? 0.12, { shape: 'rect', bc, dc, s, sClear: s - dh, Asx: p.legs * ah, Asy: p.legs * ah, fyh: p.fyh * 1e6, rhoCC: bars.length * ab / (bc * dc), w: Array(4 * (p.top - 1)).fill(gap) });
  const f = rcRect(b, h, c, bars, { cover: { t: 'concrete', fc, ec0: 0.002, fcu: 0, ecu: 0.006 }, core: { t: 'concrete', fc: m.fcc, ec0: m.ecc, fcu: m.residual, ecu: m.ecu }, steel: steelLaw(200e9, p.fy * 1e6, p.hard ?? 0.01, true), nz: 20, ny: 10 });
  const conc = material('Concrete', 4700e6 * Math.sqrt(p.fc), 0.2, 0, fc, 0), els = fibered([beam(v(), v(0, 0, L), conc, secRect(b, h), { id: 'column' })], { name: 'RC', ...f, nip: p.nip ?? 3 });
  const model = mk(els, [support(v(), 'fixed'), support(v(0, 0, L), 'uy rx rz')], [pointLoad(v(0, 0, L), v(0, 0, -p.P * 1000), v(), 'G'), pointLoad(v(0, 0, L), v(1000, 0, 0), v(), 'H')]);
  return solve(model, { kind: 'nl-static', nl: { geometry: 'pdelta', gravity: 'G', gravitySteps: 5, pattern: 'H', direction: 'x', node: nearestNode(model, v(0, 0, L)), protocol: protocol.map(x => x / 1000), step: 0.0005 } }, 1, 1);
};

/** Simply supported beam with a point load at midspan; the bars lie in two layers whose centroid is at the published effective depth. */
export const rcBeam: ExperimentBuilder = p => {
  const b = p.b / 1000, h = p.h / 1000, L = p.L / 1000, A1 = p.n1 * p.a1 * 1e-6, A2 = p.n2 * p.a2 * 1e-6, gap = p.layerGap / 1000, y1 = h - p.d / 1000 - A2 / (A1 + A2) * gap, fc = p.fc * 1e6;
  // Compression at +z (top). The bars of a layer lie at one height, so their positions across the width do not matter here.
  const lay: { bars: Bars; fy: number }[] = [{ bars: [[0, -h / 2 + y1, A1]], fy: p.fy1 }, { bars: [[0, -h / 2 + y1 + gap, A2]], fy: p.fy2 }, { bars: [[0, h / 2 - p.dTop / 1000, p.nTop * p.aTop * 1e-6]], fy: p.fyTop }];
  const conc = { t: 'concrete' as const, fc, ec0: p.ec0 ?? 0.002, fcu: 0, ecu: 0.006 }, f = rcRect(b, h, 0, [], { cover: conc, core: conc, steel: steelLaw(200e9, 1, 0.01, true), nz: 40, ny: 1 });
  const mats = [conc, conc, ...lay.map(l => steelLaw(200e9, l.fy * 1e6, p.hard ?? 0.01, true))], fibers = [...f.fibers, ...lay.flatMap((l, i) => l.bars.flatMap(q => [[q[0], q[1], -q[2], 1], [q[0], q[1], q[2], 2 + i]]))];
  const mat = material('Concrete', p.Ec * 1e6, 0.2, 0, fc, 0), els = fibered([beam(v(), v(L / 2, 0, 0), mat, secRect(b, h), { id: 'left' }), beam(v(L / 2, 0, 0), v(L, 0, 0), mat, secRect(b, h), { id: 'right' })], { name: 'RC', fibers, mats, nip: p.nip ?? 3 });
  const mid = v(L / 2, 0, 0), model = mk(els, [support(v(), 'ux uy uz rx rz'), support(v(L, 0, 0), 'uy uz rx rz'), support(mid, 'uy')], [pointLoad(mid, v(0, 0, -1000), v(), 'P')]);
  return solve(model, { kind: 'nl-static', nl: { geometry: 'linear', pattern: 'P', direction: 'z', node: nearestNode(model, mid), protocol: [-(p.dMax ?? 60) / 1000], step: 0.0005 } }, 1, -1);
};

/** Pitched portal frame of rectangular hollow sections with rounded corners, pinned bases, half of V at the middle of each rafter and H at one eave. The force is V. */
export const rhsPortal: ExperimentBuilder = p => {
  const S = p.span / 1000, e = p.eaves / 1000, a = p.apex / 1000, h = p.h / 1000, b = p.b / 1000, t = p.t / 1000, re = p.re / 1000, ri = Math.max(0, re - t), sec = secRectHollow(b, h, t);
  const fibers = outlineFibers(sec, 16), k = 1 - Math.PI / 4;
  // Rounded corners: the area outside the outer arc goes, the area outside the inner arc is steel. Centroid of such a spandrel: 0.2234 r from both faces.
  for (const y of [-1, 1]) for (const z of [-1, 1]) for (const [r, o, s] of [[re, 0, -1], [ri, t, 1]]) fibers.push([y * (b / 2 - o - 0.2234 * r), z * (h / 2 - o - 0.2234 * r), s * k * r * r, 0]);
  const steel = material('Steel', p.E * 1e6, 0.3, 0, p.fy * 1e6, 0), A = v(), B = v(0, 0, e), C = v(S / 4, 0, (e + a) / 2), D = v(S / 2, 0, a), E = v(3 * S / 4, 0, (e + a) / 2), F = v(S, 0, e), G = v(S, 0, 0), n = p.n ?? 4;
  // Inner sleeves stiffen the knees over this length of the column and the rafter, so that hinges form next to them: these pieces stay elastic.
  const sl = (p.sleeve ?? 0) / 1000, toward = (q: V3, r: V3, x: number): V3 => { const l = Math.hypot(r.x - q.x, r.y - q.y, r.z - q.z); return v(q.x + (r.x - q.x) * x / l, q.y, q.z + (r.z - q.z) * x / l); };
  const runs: [V3, V3, boolean][] = sl > 0 ? [[A, toward(B, A, sl), true], [toward(B, A, sl), B, false], [B, toward(B, C, sl), false], [toward(B, C, sl), C, true], [C, D, true], [D, E, true], [E, toward(F, E, sl), true], [toward(F, E, sl), F, false], [F, toward(F, G, sl), false], [toward(F, G, sl), G, true]] : [[A, B, true], [B, C, true], [C, D, true], [D, E, true], [E, F, true], [F, G, true]];
  // The horizontal load acts on the windward column, so the column is divided there.
  if (p.hH && p.hH < p.eaves - (p.sleeve ?? 0)) { const [q, top, y] = runs[0], at = v(0, 0, p.hH / 1000); runs.splice(0, 1, [q, at, y], [at, top, y]); }
  const chain = (yielding: boolean) => runs.flatMap(([q, r, y], i) => (y === yielding ? beamChain(q, r, y ? n : 1, steel, sec, { id: `m${i + 1}` }) : []));
  const els0 = [...chain(false), ...fibered(chain(true), { name: 'RHS', fibers, mats: [steelLaw(p.E * 1e6, p.fy * 1e6, p.hard ?? 0.01, false)], nip: p.nip ?? 5 })];
  // The collar tie joins the middles of the rafters; pinned at its ends, it carries axial force only.
  const els: ElementPart[] = p.tie ? [...els0, beam(C, E, steel, secRect(0.05, 0.05), { id: 'tie', type: 'truss' })] : els0;
  const nodes = els.flatMap(x => (x.kind === 'beam' ? [x.a, x.b] : [])), H = 1000 / p.ratio;
  const model = mk(els, [support(A, 'ux uy uz rx rz'), support(G, 'ux uy uz rx rz'), ...nodes.map(q => support(q, 'uy'))], [pointLoad(C, v(0, 0, -500), v(), 'P'), pointLoad(E, v(0, 0, -500), v(), 'P'), pointLoad(p.hH ? v(0, 0, p.hH / 1000) : B, v(H, 0, 0), v(), 'P')]);
  const sway = p.sway === 1, node = nearestNode(model, sway ? F : D);
  return solve(model, { kind: 'nl-static', nl: { geometry: p.first ? 'linear' : 'corot', pattern: 'P', direction: sway ? 'x' : 'z', node, protocol: [(sway ? 1 : -1) * (p.dMax ?? 250) / 1000], step: 0.002 } }, 1, sway ? 1 : -1);
};
export const EXPERIMENT_BUILDERS: Record<string, ExperimentBuilder> = { rcColumn, rcBeam, rhsPortal };
